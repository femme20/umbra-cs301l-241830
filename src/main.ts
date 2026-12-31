import { compare as comparePlans, review } from "./compare";
import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import {
  Body,
  Controller,
  Get,
  Post,
  UseGuards,
  Module,
  Param,
  Query,
  Req,
  Injectable,
  ExecutionContext,
  BadRequestException,
  UnauthorizedException,
  ValidationPipe,
  Header,
  Res,
  Catch,
  ExceptionFilter,
  HttpException,
} from "@nestjs/common";
import { static as files, Request, Response, NextFunction } from "express";
import { compare, hashSync } from "bcryptjs";
import jwt from "jsonwebtoken";
import { randomUUID, randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { collectDefaultMetrics, register, Histogram } from "prom-client";
import { init, db, Ledger } from "./store";
import { Command, Login } from "./night";
import {
  sky,
  chord,
  probability,
  model,
  modelMetadata,
  catalogueHash,
  search,
  evaluate,
} from "./sky";
const release = process.env.RELEASE_ID || process.env.IMAGE || "local";
const node = process.env.INSTANCE_ID || hostname();
const parseList = (value: string) => value.split(",").map((item) => item.trim()).filter(Boolean);
function parseAt(value?: string) {
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw new BadRequestException("Query parameter at must be a non-negative integer");
  return Number(value);
}
const secret = process.env.JWT_SECRET || randomBytes(48).toString("hex");
if (
  process.env.DATABASE_URL &&
  (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)
)
  throw new Error("Set a shared signing key");
const credentials = new Map(
  ["director", "observer", "analyst"].map((role) => {
    const pass = process.env[role.toUpperCase() + "_PASSWORD"];
    if (process.env.DATABASE_URL && !pass)
      throw new Error("Configure role passwords");
    return [role, hashSync(pass || role + "-local", 10)];
  }),
);
const auth = { issuer: "umbra", audience: "console" };
const latency = new Histogram({
  name: "umbra_http_seconds",
  help: "HTTP latency",
  labelNames: ["method", "status"],
  buckets: [0.005, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
});
collectDefaultMetrics();
@Injectable()
class Session {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();
    try {
      const payload = jwt.verify(
        (req.headers.authorization || "").replace(/^Bearer /, ""),
        secret,
        { ...auth, algorithms: ["HS256"] },
      );
      req.actor = payload.sub;
    } catch {
      throw new UnauthorizedException();
    }
    if (req.params.id && !/^[a-z0-9-]{1,40}$/.test(req.params.id))
      throw new BadRequestException("Invalid campaign");
    return true;
  }
}
@Catch()
class RequestExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: any) {
    const http = host.switchToHttp();
    const response = http.getResponse() as Response;
    const requestId = String(response.getHeader("X-Request-Id") || randomUUID());
    const status = exception instanceof HttpException ? exception.getStatus() : 500;
    const payload = exception instanceof HttpException ? exception.getResponse() : null;
    const message = typeof payload === "string"
      ? payload
      : payload && typeof payload === "object" && "message" in payload
        ? (payload as { message: unknown }).message
        : status === 500 ? "Internal server error" : "Request rejected";
    response.status(status).json({ statusCode: status, requestId, message });
  }
}
@Controller()
class Public {
  @Get("health") async health() {
    await db.query("SELECT 1");
    return {
      ok: true,
      release,
      node,
      catalogueHash,
      modelVersion: modelMetadata.version,
    };
  }
  @Get("metrics")
  @Header("Content-Type", "text/plain; version=0.0.4")
  metrics() {
    return register.metrics();
  }
  @Post("login") async login(@Body() input: Login) {
    if (!(await compare(input.password, credentials.get(input.name)!)))
      throw new UnauthorizedException();
    return {
      role: input.name,
      token: jwt.sign({}, secret, {
        ...auth,
        subject: input.name,
        expiresIn: "45m",
      }),
    };
  }
}
@Controller("api")
@UseGuards(Session)
class ConsoleApi {
  constructor(private readonly ledger: Ledger) {}
  @Get("sky") catalogue() {
    return {
      ...sky,
      release,
      node,
      catalogueHash,
      model: { ...model, ...modelMetadata },
      stations: sky.stations.map((s) => ({
        ...s,
        p: probability(s),
        predictions: sky.hypotheses.map((h) => chord(s, h, sky.speed)),
      })),
    };
  }
  @Get("search") solve(@Query("exclude") exclude = "") {
    return search(sky, parseList(exclude));
  }
  @Get("compare") plans(
    @Query("exclude") exclude = "",
    @Query("extra") extra = "0",
  ) {
    if (extra !== "0" && extra !== "1")
      throw new BadRequestException("Query parameter extra must be 0 or 1");
    return comparePlans(parseList(exclude), Number(extra));
  }
  @Get("night/:id/review") async review(
    @Param("id") id: string,
    @Query("omit") omit?: string,
    @Query("at") at?: string,
  ) {
    return review(
      await this.ledger.read(id, parseAt(at)),
      omit,
    );
  }
  @Get("score") score(@Query("sites") sites = "") {
    return evaluate(sky, parseList(sites));
  }
  @Get("night/:id") async state(
    @Param("id") id: string,
    @Query("at") at: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.ledger.readResult(id, parseAt(at));
    response.setHeader("X-Cache", result.cache);
    return result.data;
  }
  @Get("night/:id/events") events(
    @Param("id") id: string,
    @Query("upto") upto?: string,
  ) {
    return this.ledger.events(id, parseAt(upto));
  }
  @Post("night/:id") command(
    @Param("id") id: string,
    @Body() c: Command,
    @Req() req: Request & { actor: string },
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.ledger.applyResult(id, c, req.actor).then((result) => {
      response.setHeader("X-Outcome", result.replayed ? "replayed" : "accepted");
      response.setHeader("X-Version", String(result.data.version));
      return result.data;
    });
  }
}
@Module({ controllers: [Public, ConsoleApi], providers: [Session, Ledger] })
class App {}
async function main() {
  await init();
  const app = await NestFactory.create(App);
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );
  app.use((req: Request, res: Response, next: NextFunction) => {
    const request = randomUUID(),
      stop = latency.startTimer();
    res.setHeader("X-Request-Id", request);
    res.setHeader("X-Node", node);
    res.setHeader("X-Release", release);
    res.on("finish", () => {
      const seconds = stop({
        method: req.method,
        status: String(res.statusCode),
      });
      console.log(
        JSON.stringify({
          request,
          node,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          seconds,
          actor: (req as Request & { actor?: string }).actor,
          campaign: req.path.match(/^\/api\/night\/([^/]+)/)?.[1],
          action: req.method === "POST" && req.path.startsWith("/api/night/")
            ? (req as Request & { body?: { action?: string } }).body?.action
            : undefined,
          outcome: res.statusCode >= 400
            ? "rejected"
            : res.getHeader("X-Outcome") || "accepted",
          version: res.getHeader("X-Version"),
        }),
      );
    });
    next();
  });
  app.use(files("public"));
  app.useGlobalFilters(new RequestExceptionFilter());
  await app.listen(
    Number(process.env.PORT || 3000),
    process.env.HOST || "127.0.0.1",
  );
}
void main();

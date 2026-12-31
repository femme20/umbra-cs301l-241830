import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import {
  IsInt,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  ArrayMaxSize,
  IsArray,
  Min,
  Max,
  Length,
} from "class-validator";
import {
  sky,
  modelMetadata,
  catalogueHash,
  evaluate,
  infer,
  probability,
  Report,
  Sky,
} from "./sky";
export class Command {
  @Matches(/^[A-Za-z0-9_-]{1,80}$/) key!: string;
  @IsInt() @Min(0) version!: number;
  @IsIn(["plan", "lock", "report", "seal"]) action!: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(18)
  @IsString({ each: true })
  sites?: string[];
  @IsOptional() @IsString() station?: string;
  @IsOptional() @IsIn(["HIT", "MISS", "CLOUD"]) kind?: Report["kind"];
  @IsOptional() @IsInt() @Min(1) revision?: number;
  @IsOptional() @IsInt() @Min(-60000) @Max(60000) start?: number;
  @IsOptional() @IsInt() @Min(-60000) @Max(60000) end?: number;
}
export class Login {
  @IsIn(["director", "observer", "analyst"]) name!: string;
  @IsString() @Length(8, 120) password!: string;
}
export type State = {
  phase: string;
  version: number;
  sites: string[];
  reports: Report[];
  catalogueHash?: string;
  modelVersion?: string;
  catalogue?: Sky;
  modelInfo?: typeof modelMetadata;
  forecasts?: Record<string, number>;
};
export const opening = (): State => ({
  phase: "Draft",
  version: 0,
  sites: [],
  reports: [],
  catalogueHash,
  modelVersion: modelMetadata.version,
  catalogue: structuredClone(sky),
  modelInfo: structuredClone(modelMetadata),
  forecasts: Object.fromEntries(
    sky.stations.map((station) => [station.id, probability(station)]),
  ),
});
export function decide(before: State, c: Command, actor: string): State {
  if (actor !== (c.action === "report" ? "observer" : "director"))
    throw new ForbiddenException();
  if (c.version !== before.version)
    throw new ConflictException("Campaign changed");

  const has = (name: keyof Command) => c[name] !== undefined;
  if (c.action === "plan") {
    if (
      !has("sites") ||
      has("station") ||
      has("kind") ||
      has("revision") ||
      has("start") ||
      has("end")
    )
      throw new BadRequestException("Invalid plan payload");
  } else if (c.action === "lock" || c.action === "seal") {
    if (
      has("sites") ||
      has("station") ||
      has("kind") ||
      has("revision") ||
      has("start") ||
      has("end")
    )
      throw new BadRequestException("Invalid action payload");
  } else if (c.action === "report") {
    if (has("sites") || !has("station") || !has("kind"))
      throw new BadRequestException("Invalid observation payload");
    if (c.kind === "CLOUD" || c.kind === "MISS") {
      if (has("start") || has("end"))
        throw new BadRequestException("Invalid observation payload");
    }
  }

  const state = structuredClone(before);
  if (c.action === "plan" && state.phase === "Draft") {
    state.sites = evaluate(state.catalogue ?? sky, c.sites ?? []).sites;
  } else if (
    c.action === "lock" &&
    state.sites.length &&
    state.phase === "Draft"
  ) {
    state.phase = "Live";
  } else if (c.action === "report" && state.phase === "Live") {
    if (
      !c.station ||
      !state.sites.includes(c.station) ||
      !c.kind ||
      !c.revision
    )
      throw new BadRequestException("Invalid observation");
    if (
      c.kind === "HIT" &&
      (c.start == null || c.end == null || c.end <= c.start)
    )
      throw new BadRequestException("Invalid contacts");
    const prior = state.reports.find((r) => r.station === c.station);
    const acceptedRevision = prior ? prior.revision + 1 : 1;
    if (c.revision !== acceptedRevision)
      throw new ConflictException("Revision conflict");
    state.reports = state.reports.filter((r) => r.station !== c.station);
    state.reports.push({
      station: c.station,
      kind: c.kind,
      revision: c.revision,
      ...(c.kind === "HIT" ? { start: c.start, end: c.end } : {}),
    });
  } else if (
    c.action === "seal" &&
    state.phase === "Live" &&
    state.reports.length === state.sites.length
  ) {
    state.phase = "Sealed";
  } else throw new ConflictException("Action unavailable");
  state.version++;
  return state;
}
export function view(s: State) {
  const world = s.catalogue ?? sky;
  return {
    ...s,
    plan: s.sites.length ? evaluate(world, s.sites) : null,
    posterior: infer(world, s.reports),
  };
}

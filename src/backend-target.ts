import type {RecordIndex,RecordBinding} from "./record-index";
import {need} from "./traversal-model";
import {find} from "./query-contract";
import {recordFamily} from "./record-modules";

// Consumers share the generated Arch values and all dependent records.
export function backendTarget(ctx:RecordIndex,arch:RecordBinding){
  const family=recordFamily(ctx,find(arch.owner,"Target")),group=family.groups.get(arch.owner);
  need(group&&group.ts.includes("export const Arch = {"),"target architecture input");
  for(const dep of family.full.keys())ctx.link(dep);
  for(const g of family.groups.values())ctx.provide(g.scope,g.key,g.ts,undefined,!!g.directory);
  const target=group.spec;
  const architectures=new Set(group.ts.split("export const Arch = {")[1].split("}")[0].split(",").map(entry=>entry.split(":")[0].trim()));
  return {target,architectures};
}

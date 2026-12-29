// Lower &mut Local to a returned index and a write through its matched
// lvalue. Other leaf inputs (notably Ty) are read-only in this contract.
import type {RecordBinding,RecordIndex} from "./record-index";
import {checkSimilarity} from "./similarity";
import {moduleSpec} from "./collection-graph";
import {need} from "./traversal-model";
import {render} from "./walk-render";
import {indent} from "./record-code";
import {requireShape} from "./record-repetitions";
import {substitute} from "./visitor-walker";
import {WalkBody} from "./walk-body";
import {publishWalkBody} from "./walk-collect";
import {compareWalker,mutablePeer} from "./walk-mut-check";
import {setup} from "./walk-setup";

function writeLocals(ts:string){
  const pending=new Map<string,string>();
  return ts.split("\n").map(line=>{
    const bind=line.match(/^\s*let (\w+) = (\w+\.\w+|RETURN_PLACE);$/);
    const tuple=line.match(/^\s*let \{ 0: (\w+), 1: \w+ \} = (\w+\.\w+);$/);
    if(bind)pending.set(bind[1],bind[2]==="RETURN_PLACE"?bind[1]:bind[2]);
    if(tuple)pending.set(tuple[1],tuple[2]+"[0]");
    if(!line.includes(".visit_local("))return line;
    const call=line.match(/^(\s*)self\.visit_local\((\w+),/);
    const slot=call&&pending.get(call[2]);
    need(call&&slot,"unhandled &mut local pattern");
    pending.delete(call[2]);
    return call[1]+slot+" = "+line.trim();
  }).join("\n");
}
export function remapVisitor(ctx:RecordIndex,trait:RecordBinding,api:string){
  const {m,peer}=mutablePeer(trait);
  const names={visitor:peer.name,entry:"visit_body",bodyType:"Body",local:"visit_local",index:"Local",context:"PlaceContext",location:"Location"};
  const w=setup(ctx,peer,names,peer.owner),c=new WalkBody(ctx,w);
  c.visit(names.entry);
  const walk=publishWalkBody(c);
  const methods=new Map([...w.base.code,...c.methods]);
  const entry=(entry:string)=>compareWalker(m,w,methods.keys(),{entry,tcx:"tcx"});
  const first=entry(names.entry),second=entry("visit_body_preserves_cfg");
  const a=first.slots;
  need(m.life===w.life&&m.life==="tcx"&&first.route.borrow==="as_mut"&&second.route.borrow==="as_mut_preserves_cfg","unexpected block iteration");
  const accessor=m.items.get(a.tcx);
  need(accessor&&!accessor.body,"no visitor context");
  requireShape(accessor.decl.row,"fn @tcx<'@short>(&'@short self)->TyCtxt<'tcx>;",a);
  for(const name of ["visit_projection","super_projection","visit_projection_elem","super_projection_elem"])methods.delete(name);
  for(const [k,v] of methods){
    if(k!==a.superPlace&&k!==a.local)methods.set(k,writeLocals(v));
  }
  const raw=methods.get(w.forward)!;
  const bodies=new Map<string,string>();
  for(const {params,via,actual,route} of [first,second]){
    need(route.obj==="body"&&route.field==="basic_blocks","changed block receiver");
    methods.set(params.name,params.name+"(body: Body<$tcx>) { this."+via.name+"(body); }");
    methods.set(via.name,raw.replace(w.forward,via.name)
      .replace("[bb, data] of body.basic_blocks.entries()","{index:bb,value:data} of body.basic_blocks."+route.borrow+"().iter_enumerated()")
      .replace("return_ty(body)","body.return_ty()").replace("body.local_decls.length","body.local_decls.len()")
      .replace("body.local_decls[local]","body.local_decls.at(local)"));
    bodies.set(via.name,[...via.decl.row.slice(0,-1-via.body!.length),...actual,"}"].join(" "));
  }
  methods.set(a.local,methods.get(a.local)!.replace("this."+a.superLocal,"return this."+a.superLocal));
  methods.set(a.superLocal,methods.get(a.superLocal)!.replace("{}", "{ return "+m.items.get(a.superLocal)!.params[0].name+"; }"));
  methods.set(a.tcx,"abstract "+a.tcx+"(): TyCtxt<$tcx>;");
  const emit=(s:string)=>substitute(s,a);
  methods.set(a.superPlace,emit(`@superPlace(@object: Place<$tcx>, @ctx: PlaceContext, @loc: Location) {
    @object.@localField = this.@local(@object.@localField, @ctx, @loc);
    let @updated = this.@process(@object.@projection, @loc);
    if (@updated) @object.@projection = this.@tcx().@intern(@updated);
}`));
  methods.set(a.process,emit(`@process(@projection: readonly PlaceElem<$tcx>[], @loc: Location) {
    let mut_projection = Cow.Borrowed(@projection);
    for (let @i = 0; @i < mut_projection.len(); @i++) {
        let @elem = this.@element(mut_projection.get(@i), @loc);
        if (@elem) {
            mut_projection.set(@i, @elem);
        }
    }
    return mut_projection.owned();
}`));
  methods.set(a.visitTy,methods.get(a.visitTy)!.replace("\n}", "\n    return "+a.ty+";\n}"));
  const types=["Field","OpaqueCast","UnwrapUnsafeBinder"].map(k=>emit(`        case "${k}": {
            let ${k==="Field"?"[@field, @ty]":"@ty"} = @elem.${k};
            let @n = this.@visitTy(@ty, @tyContext.Location(@loc));
            if (@ty !== @n) return Some({kind:"${k}", ${k}: ${k==="Field"?"[@field, @n]":"@n"}});
            else return None;
        }`)).join("\n");
  methods.set(a.element,emit(`@element(@elem: PlaceElem<$tcx>, @loc: Location): Option<PlaceElem<$tcx>> {
    switch (@elem.kind) {
        case "Index": {
            let @idx = @elem.Index;
            let @next = this.@local(@idx, @context.NonMutatingUse(NonMutatingUseContext.Copy), @loc);
            if (@next === @idx) return None;
            else return Some({kind:"Index", Index:@next});
        }
${types}
        case "Deref": case "PhantomDeref": case "ConstantIndex": case "Subslice": case "Downcast": case "Wrap": return None;
    }
}`));
  const original=walk.methods,start=original.indexOf("export class "),end=original.indexOf("\n}",start)+2;
  need(start>0&&end>start,"invalid visitor class");
  const fields=original.slice(original.indexOf("{")+1,original.indexOf("}"))
    .split(",").map(name=>name.trim()).filter(name=>name!=="Body");
  const imports='import * as m from "./'+ctx.relative(w.root,"walk").split("/").at(-1)+'";\n'+
    'import { variant, assert_enum, Cases, Option, Some, None, bool, usize, unreachable, assert_eq, matches, Cow, mut } from "@rc2ts/idx";\n'+
    'import type { Body, TyCtxt } from "'+api+'";\n';
  // A glob becomes a namespace import. Keep variant names, string
  // literals and field labels intact when qualifying the resolved names.
  function qualify(s:string){
    return s.replace(/enum \w+ \{[^}]*\}|"[^"]*"|(?<![.$\w])\w+(?![\w:])/g,k=>fields.includes(k)?"m."+k:k);
  }
  function mutable(method:typeof first.params){
    let code=methods.get(method.name)!;
    const names=new Set(method.params.filter(p=>p.type[0]==="&"&&p.type[1]==="mut").map(p=>p.name));
    code=code.replace(/^[^\n]+?\)/,s=>s.replace(/(\w+): ([\w$]+(?:<\$tcx>)?)/g,
      (match,name,type)=>names.has(name)?name+": mut<"+type+">":match));
    if((code.match(/\bthis\./g)?.length??0)>1&&!code.includes("let self =")){
      code=code.replace(/\bthis\./g,"self.").replace("{\n","{\n    let self = this;\n");
    }
    return indent(code.replace(/if \(!([a-z_]+) \|\| typeof \1 !== "object"\) throw TypeError\("invalid enum"\);/g,"assert_enum($1);"));
  }
  const prefix=original.indexOf("export function as_ref",end);
  need(prefix>end,"missing immutable place operations");
  const {visit,data}=render(c);
  const begin=visit.source.indexOf(w.head.join(" ")),stop=visit.source.indexOf("\n}",begin)+2;
  need(begin>0&&stop>begin&&visit.source.endsWith(data.prefix.source),"missing visitor source");
  const all=[...m.items.values()].filter(f=>methods.has(f.name));
  need(all.length===methods.size,"missing mutable visitor method");
  // The two loans permit different operations on BasicBlocks. A caller
  // of the preserving entry cannot reach the cache-invalidating entry.
  function borrow(omit:typeof first,suffix:string){
    const list=all.filter(f=>f!==omit.params&&f!==omit.via);
    const ts=imports+qualify('export abstract class '+trait.name+'<$tcx> {\n'+list.map(mutable).join("\n")+
      "\n}"+original.slice(end,prefix).trimEnd()+"\n");
    const source=visit.source.slice(0,begin)+m.head.join(" ")+" {\n"+
      list.map(f=>bodies.get(f.name)??f.decl.row.join(" ")).join("\n")+"\n}"+visit.source.slice(stop,-data.prefix.source.length);
    checkSimilarity(trait.owner.id+"::"+suffix,source,ts);
    const path=moduleSpec(trait.owner)+"/"+suffix;
    ctx.provide(trait.owner,suffix,ts,path);
    return path;
  }
  return {walk:walk.visitor,edit:borrow(second,"edit"),keep:borrow(first,"keep")};
}

// A borrowed pointer cast to *const () can stay a JS reference while
// travelling through a single synchronous thread-local cell.
import {basename} from "node:path";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {decl} from "./receiver-types";
import {stringToken} from "./record-code";
import {typeName,variants} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";

function environment(ctx:RecordIndex,s:string,vars:Record<string,string>){
  const {scope}=ctx;
  const {Ty,Global,Deps,Job,cell,ignore}=vars;
  const deps=binding(scope,Deps,"enum"),job=binding(scope,Job,"struct"),ty=binding(scope,Ty,"struct");
  need(binding(scope,Global,"struct").owner===ty.owner&&ty.owner===scope.parent?.(),"context input ownership");
  signature(ty.owner,"pub struct "+Ty+"<'tcx>{gcx:&'tcx "+Global+"<'tcx>,}");
  signature(ty.owner,"pub sess:&'tcx Session,");
  need(binding(ty.owner,"Session","struct").owner.id==="rustc_session::session","session identity");
  const d=decl(deps),choices=variants(d.row.slice(d.row.indexOf("{")+1,-1));
  need(shape(d.row.slice(d.start),"enum "+Deps+"<'a>{Allow(&'a Lock<TaskDeps>),EvalAlways,Ignore,Forbid,}")&&
    choices.has(ignore)&&!choices.get(ignore)?.tuple,"task dependency mode");
  signature(job.owner,"pub struct "+Job+"(pub NonZero<u64>);");
  const sync=scope.find(["sync","assert_dyn_sync"]),defer=scope.find(["rustc_data_structures","defer"]);
  need(sync?.kind==="fn"&&defer?.kind==="fn"&&defer.owner.id==="rustc_data_structures"&&
    sync.owner.id===defer.owner.id+"::marker","marker and cleanup bindings");
  signature(sync.owner,"pub fn assert_dyn_sync<T:?Sized+PointeeSized+DynSync>(){}");
  signature(defer.owner,"pub fn defer<F:FnOnce()>(f:F)->OnDrop<F>{OnDrop(Some(f))}");
  signature(defer.owner,"pub struct OnDrop<F:FnOnce()>(Option<F>);");
  signature(defer.owner,"impl<F:FnOnce()> Drop for OnDrop<F>{#[inline] fn drop(&mut self){if let Some(f)=self.0.take(){f();}}}");
  const slot=binding(scope,cell,"const");
  need(slot.owner.id===vars.pool+"::"+vars.local,"thread-local binding");
  signature(slot.owner,"use std::cell::Cell;");
  signature(slot.owner,"use std::ptr;");
  signature(slot.owner,"thread_local!(pub static "+cell+":Cell<*const ()> =const{Cell::new(ptr::null())});");
  const spec=ctx.provide(slot.owner,cell,[
    'import { scopedCell } from "@rc2ts/flow";','export type ptr = object;',
    'export const '+cell+' = scopedCell<ptr>();',""
  ].join("\n"));
  ctx.provide(scope,"inputs",[
    'import type { Session } from "@rc2ts/flow";',
    'import type { NonZero } from "@rc2ts/compat";',
    'export { Option, Some, None, usize } from "@rc2ts/compat";',
    'export type _ = unknown;',
    'export type '+Job+' = NonZero<bigint>;',
    'export type '+Deps+'<a> = { Allow: object } | 1 | 2 | 3;',
    'export const '+Deps+' = { EvalAlways: 1, Ignore: 2, Forbid: 3 } as const;',
    'export type '+Global+'<tcx> = { readonly sess: Session };',
    'export class '+Ty+'<tcx> { constructor(readonly gcx: '+Global+'<tcx>) {} }',""
  ].join("\n"));
  return s.replace("@inputs","./"+basename(scope.file,".rs")+".inputs").replace("@importPath",spec);
}

export function scopedContext(tokens:Row,get?:()=>RecordIndex):string|undefined{
  if(!get||!tokens.includes("assert_dyn_sync")||!tokens.includes("defer")||!tokens.includes("is_null"))return;
  const row:Row=[],comments:{at:number;text:string}[]=[];
  for(const t of tokens)if(t.startsWith("//"))comments.push({at:row.length,text:t});else row.push(t);
  const message=row.indexOf("expect")+2;
  if(message<2||!row[message]?.startsWith('"'))return;
  const literal=JSON.stringify(stringToken(row[message]));
  const vars=shape(row.toSpliced(message,1,"message"),`
    use rustc_data_structures::sync;
    use super::{@Global,@Ty};
    use crate::@graph::@Deps;
    use crate::@query::@Job;
    pub struct @Ctx<'@life,'@tcx>{
      pub @tcxField:@Ty<'@tcx>,pub @job:Option<@Job>,pub @depth:usize,pub @deps:@Deps<'@life>,
    }
    impl<'@life,'@tcx> @Ctx<'@life,'@tcx>{
      pub fn @create(@gcx:&'@tcx @Global<'@tcx>)->Self{
        let @tcxField=@Ty{@gcx};
        @Ctx{@tcxField,@job:None,@depth:0,@deps:@Deps::@ignore}
      }
    }
    use @pool::@local::@cell;
    #[inline] fn @erase(@value:&@Ctx<'_,'_>)->*const (){@value as *const _ as *const ()}
    #[inline] unsafe fn @downcast<'@life,'@tcx>(@value:*const ())->&'@life @Ctx<'@life,'@tcx>{
      unsafe{&*(@value as *const @Ctx<'@life,'@tcx>)}
    }
    #[inline] pub fn @enter<'@life,'@tcx,F,R>(@value:&@Ctx<'@life,'@tcx>,f:F)->R where F:FnOnce()->R,{
      @cell.with(|@slot|{
        let @old=@slot.replace(@erase(@value));
        let @reset=rustc_data_structures::defer(move || @slot.set(@old));
        f()
      })
    }
    #[inline] #[track_caller] pub fn @optional<F,R>(f:F)->R where F:for<'@life,'@tcx> FnOnce(Option<&@Ctx<'@life,'@tcx>>)->R,{
      let @value=@cell.get();
      if @value.is_null(){ f(None) }else{
        sync::assert_dyn_sync::<@Ctx<'_,'_>>();
        unsafe{ f(Some(@downcast(@value))) }
      }
    }
    #[inline] pub fn @required<F,R>(f:F)->R where F:for<'@life,'@tcx> FnOnce(&@Ctx<'@life,'@tcx>)->R,{
      @optional(|@opt|f(@opt.expect(message)))
    }
    #[inline] pub fn @access<F,R>(f:F)->R where F:for<'@tcx> FnOnce(@Ty<'@tcx>)->R,{
      @required(|@value|f(@value.@tcxField))
    }
    #[inline] #[track_caller] pub fn @accessOpt<F,R>(f:F)->R where F:for<'@tcx> FnOnce(Option<@Ty<'@tcx>>)->R,{
      @optional(#[track_caller] |@opt|f(@opt.map(|@value|@value.@tcxField)),)
    }
  `);
  if(!vars)return;
  const ctx=get(),scope=ctx.scope;
  need(vars.gcx==="gcx"&&vars.tcx==="tcx"&&vars.life==="a"&&scope.prelude("Option")&&scope.prelude("FnOnce")&&
    scope.primitive("usize")&&scope.find(["crate",vars.graph,vars.Deps])?.owner===binding(scope,vars.Deps).owner&&
    scope.find(["crate",vars.query,vars.Job])?.owner===binding(scope,vars.Job).owner,"scoped context imports");
  const names=["enter","optional","required","access","accessOpt"];
  need(new Set(names.map(k=>vars[k])).size===names.length&&vars.value!=="f"&&vars.slot!=="f"&&
    ![vars.slot,vars.old,"f"].includes(vars.reset)&&vars.old!==vars.slot&&vars.old!=="f","distinct closure bindings");
  let cursor=0;
  const fields=row.indexOf("struct"),ns=scope.id.split("::").at(-1)!;
  const commentsByLine:Row=[];
  const note=(k:string,indent=0)=>{
    let end=Infinity;
    if(k==="assert")end=row.indexOf("assert_dyn_sync");
    else if(["job","tcxField","depth","deps"].includes(k))end=row.findIndex((v,i)=>i>fields&&row[i-1]==="pub"&&v===vars[k]);
    else if(names.includes(k))end=row.findIndex((v,i)=>i>0&&row[i-1]==="fn"&&v===vars[k]);
    else if(k)end=row.indexOf(vars[k]);
    const result:Row=[];
    while(cursor<comments.length&&comments[cursor].at<=end)result.push(" ".repeat(indent)+comments[cursor++].text);
    if(!result.length)return "";
    commentsByLine.push(result.join("\n"));
    return "\x00"+(commentsByLine.length-1)+"\x00\n";
  };
  need(typeName(ns)&&vars.opt!=="f"&&vars.old!=="f"&&!names.some(k=>vars[k]==="__proto__"),"context names");
  const ts=`${note("Global")}import { sync, rustc_data_structures } from "@rc2ts/flow";
import { @Global, @Ty, @Deps, @Job, Option, usize, _, Some, None } from "@inputs";

${note("Ctx")}export interface @Ctx<a, tcx> {
${note("tcxField",4)}    @tcxField: @Ty<tcx>,
${note("job",4)}    @job: Option<@Job>,
${note("depth",4)}    @depth: usize,
${note("deps",4)}    @deps: @Deps<a>,
}

${note("create")}export const @Ctx = {
    @create<tcx>(@gcx: @Global<tcx>) {
        const @tcxField = new @Ty(@gcx);
        return { @tcxField, @job: None, @depth: 0, @deps: @Deps.@ignore };
    }
};

${note("cell")}import { @cell, ptr } from "@importPath";

${note("erase")}function @erase(@value: @Ctx<_, _>): ptr { return @value; }
${note("downcast")}function @downcast<a, tcx>(@value: ptr): @Ctx<a, tcx> {
    return @value as @Ctx<a, tcx>;
}

export const ${ns} = {
${note("enter",4)}    @enter<a, tcx, F, R>(@value: @Ctx<a, tcx>, f: F & (() => R)): R {
        return @cell.with(@slot => {
            const @old = @slot.replace(@erase(@value));
            using @reset = rustc_data_structures.defer(() => @slot.set(@old));
            return f();
        });
    },
${note("optional",4)}    @optional<F, R>(f: F & (<a, tcx>(@value: Option<@Ctx<a, tcx>>) => R)): R {
        const @value = @cell.get();
        if (@value === null) {
            return f(None);
        } else {
${note("assert",12)}            sync.assert_dyn_sync<@Ctx<_, _>>();
            return f(Some(@downcast(@value)));
        }
    },
${note("required",4)}    @required<F, R>(f: F & (<a, tcx>(@value: @Ctx<a, tcx>) => R)): R {
        return ${ns}.@optional(@opt => f(Option(@opt).expect(\x00expect\x00)));
    },
${note("access",4)}    @access<F, R>(f: F & (<tcx>(@value: @Ty<tcx>) => R)): R {
        return ${ns}.@required(@value => f(@value.@tcxField));
    },
${note("accessOpt",4)}    @accessOpt<F, R>(f: F & (<tcx>(@value: Option<@Ty<tcx>>) => R)): R {
        return ${ns}.@optional(@opt => f(@opt?.@tcxField ?? None));
    }
};
${note("")}`.replace(/@(\w+)/g,(text,k)=>Object.hasOwn(vars,k)?vars[k]:text);
  for(const id of [vars.old,vars.reset,vars.slot,vars.value,vars.opt,vars.Ctx])typeName(id);
  return environment(ctx,ts,vars).replace("\x00expect\x00",()=>literal).replace(/\x00(\d+)\x00/g,(_,i)=>commentsByLine[Number(i)]);
}

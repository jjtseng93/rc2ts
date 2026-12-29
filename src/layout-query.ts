import {implementationItems} from "./associated-impl-syntax";
import {coroutineNames} from "./coroutine-names";
import {definition} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {layoutEnum,layoutRecord,layoutTypes} from "./layout-query-records";
import {signature} from "./lint-handler";
import {quotedIndices} from "./quoted-indices";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {denseMatrix} from "./word-matrix";

const pattern=`impl Debug for @layout<'_>{
    fn fmt(&self,@f:&mut fmt::Formatter<'_>)->fmt::Result{
        @f.debug_struct(@@title)
            .field_with(@@first,|@f|{@f.debug_map().entries(self.@types.iter_enumerated()).finish()})
            .field_with(@@second,|@f|{
                let mut @map=@f.debug_map();
                for (@idx,@fields) in self.@variant.iter_enumerated(){
                    @map.key_with(|@f|{
                        let @label=ty::CoroutineArgs::@lookup(@idx);
                        if @f.alternate(){
                            write!(@f,@@long)
                        }else{
                            write!(@f,@@short)
                        }
                    });
                    @map.value_with(|@f|write!(@f,@@value));
                }
                @map.finish()
            })
            .field(@@third,&self.@conflicts)
            .finish()
    }
}`;
function display(row:Row,layout:ReturnType<typeof layoutRecord>,saved:string,key:string){
  const a:Capture={};
  // String tokens bind by value so labels and Unicode are retained.
  const strings=row.filter(t=>stringToken(t)!==undefined);
  const holes=["title","first","second","long","short","value","third"];
  need(strings.length===holes.length,"formatter labels");
  const p=pattern.replace(/@@(\w+)/g,(_,name)=>{
    const value=strings[holes.indexOf(name)];
    a[name]=JSON.stringify(stringToken(value));
    return value;
  });
  requireShape(row,p,a);
  const {types,variant,conflicts,idx,label,map,fields,f}=a;
  need(a.layout===layout.id&&layout.members.get(types)===`IndexVec<${key}, ${saved}<$tcx>>`&&
    layout.members.get(variant)===`IndexVec<VariantIdx, IndexVec<FieldIdx, ${key}>>`&&
    layout.members.get(conflicts)===`BitMatrix<${key}, ${key}>`,"debug field types");
  need(a.long===JSON.stringify("{"+label+":9}({"+idx+":?})")&&a.short===JSON.stringify("{"+label+"}")&&
    a.value===JSON.stringify("{"+fields+":?}"),"debug format arguments");
  const locals=[idx,label,map,fields,f,"self","ty","write"];
  need(new Set(locals.map(typeName)).size===locals.length,"debug bindings");
  return {lookup:a.lookup,code:`export const implDebugFor${layout.id}: Debug<${layout.id}<unknown>> = {
    fmt(self: ${layout.id}<unknown>, ${f}: fmt.Formatter): fmt.Result {
        return ${f}.debug_struct(${a.title})
            .field_with(${a.first}, ${f} => {
                return ${f}.debug_map().entries(self.${types}.iter_enumerated()).finish()
            })
            .field_with(${a.second}, ${f} => {
                let ${map} = ${f}.debug_map()
                for (const [${idx}, ${fields}] of self.${variant}.iter_enumerated()) {
                    ${map}.key_with(${f} => {
                        let ${label} = ty.CoroutineArgs.${a.lookup}(${idx})
                        if (${f}.alternate()) {
                            return write(${f}, ${a.long}, ${label}, ${idx})
                        } else {
                            return write(${f}, ${a.short}, ${label})
                        }
                    })
                    ${map}.value_with(${f} => write(${f}, ${a.value}, ${fields}))
                }
                return ${map}.finish()
            })
            .field(${a.third}, self.${conflicts})
            .finish()
    }
}`};
}

export function layoutQuery(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["CoroutineArgs","BitMatrix","newtype_index","debug_struct","field_with"].every(k=>tokens.includes(k)))return;
  const plan=implementationItems(tokens,["enum","struct","impl","!"]);
  need(plan&&plan.items.map(e=>e.kind).join()==="rustc_index,struct,struct,impl,struct,enum,enum,enum,struct","layout query records");
  const {items,groups,notes}=plan,ctx=resolve.recordIndex(),s=ctx.scope;
  const macros=["StableHash","TyDecodable","TyEncodable","TypeFoldable","TypeVisitable"];
  const paths=["std::fmt","std::fmt::Debug","rustc_abi::FieldIdx","rustc_abi::PackCoroutineLayout","rustc_abi::VariantIdx",
    "rustc_errors::ErrorGuaranteed","rustc_index::IndexVec","rustc_index::bit_set::BitMatrix",
    ...macros.map(k=>"rustc_macros::"+k),"rustc_span::def_id::DefId","rustc_span::Span","rustc_span::Symbol",
    "super::ConstValue","super::SourceInfo","crate::ty","crate::ty::CoroutineArgsExt","crate::ty::Ty"];
  const uses=groups.flat();
  need(uses.length===paths.length&&uses.every((u,i)=>!u.glob&&u.local===u.path.at(-1)&&u.path.join("::")===paths[i]),"layout imports");
  const specs=uses.slice(8,13).map(u=>{
    const dep=resolve.deriveType?.(u);
    need(s.find(u.path)?.owner.id==="rustc_macros"&&dep?.name===u.local&&!dep.attribute&&resolve.isDerive?.(u.local,[]),"derive "+u.local);
    return dep.spec;
  });
  need(new Set(specs).size===1&&s.find(["Debug"])?.owner.id==="core::fmt"&&s.prelude("Option")&&s.primitive("bool")&&s.prelude("write"),"formatting inputs");
  definition(s,"IndexVec","struct","rustc_index::vec");
  definition(s,"ty::CoroutineArgs","struct","rustc_type_ir::ty_kind::closure");
  const regions=definition(s,"ty::RegionVid","struct","rustc_type_ir::region_kind");
  const matrix=s.find(["BitMatrix"]);
  need(matrix?.owner.id==="rustc_index::bit_set","matrix provider");
  const storage=denseMatrix(ctx,matrix);
  const grouped=(keys:string[])=>{
    const imports=keys.map(path=>ctx.typeImport(s,path.split("::"),true));
    need(new Set(imports).size===1,"shared type module");
    return imports[0];
  };
  const abi=grouped(paths.slice(2,5)),errors=grouped([paths[5]]),defs=grouped([paths[13]]),span=grouped(paths.slice(14,16));
  const mir=grouped(paths.slice(16,18)),ty=grouped(["ty::Ty"]);
  const region=ctx.load(regions)?.match(/export\s*\{[^}]*\bRegionVid\b/)?ctx.link(regions):grouped(["ty::RegionVid"]);
  const inv=items[0].d.row;
  need(inv.slice(0,4).join("")==="rustc_index::newtype_index!","quoted index");
  const index=quotedIndices(ctx,["rustc_index","newtype_index"],[inv.slice(4)],true,false);
  const [id]=index.names,env=layoutTypes(items,id),api=ctx.relative(s,"api");
  const head=notes(items[0].at+1);
  const saved=layoutRecord(items[1],env,notes),layout=layoutRecord(items[2],env,notes);
  const debug=display(items[3].d.row,layout,saved.id,id);
  const names=coroutineNames(ctx,"CoroutineArgsExt",debug.lookup,abi);
  const comments=notes(items[3].at+items[3].d.row.length);
  const qualifiers=layoutRecord(items[4],env,notes);
  const enums=items.slice(5,8).map(e=>layoutEnum(e,env,notes));
  const tail=layoutRecord(items[8],env,notes);
  need(enums[0].api&&enums[1].api&&!enums[2].api,"layout variant constructors");
  ctx.provide(s,"api",`import type * as source from "${ctx.relative(s)}"
import {Self as CoroutineArgsExt} from "${names}"
import type {BitMatrix} from "${storage}"
import type {FieldIdx, VariantIdx} from "${abi}"
import type {DefId} from "${defs}"
import type {Span} from "${span}"
import type {${id}} from "${index.path}"
import type {Ty} from "${ty}"
import type {bool, Option} from "@rc2ts/compat"
export type {BitMatrix, Ty, Option, bool}
export {CoroutineArgsExt}
export namespace ty {
    export const CoroutineArgs = CoroutineArgsExt
    export type RegionVid = import("${region}").RegionVid
}
export type IndexVec<I, T> = { iter_enumerated(): Iterable<readonly [I, T]> }
export type Variant<T> = {[K in keyof T]: {tag:K; data:T[K]}}[keyof T]
type ${enums[1].id} = source.${enums[1].id}
type ${enums[2].id} = source.${enums[2].id}
${enums.map(e=>e.api).filter(Boolean).join("\n")}

export const index_format = ${index.parts[0].debug}
export interface Debug<T> { fmt(value:T, fmt:fmt.Formatter):fmt.Result }
type Fields = IndexVec<FieldIdx, ${id}>
export namespace fmt {
    export type Result = import("@rc2ts/compat").fmt.Result
    type Field = (f:Formatter) => Result
    interface Map {
        entries(pairs:Iterable<readonly [${id}, source.${saved.id}<unknown>]>):Map
        key_with(key:Field):Map
        value_with(value:Field):Map
        finish():Result
    }
    interface Struct {
        field_with(name:string, field:Field):Struct
        field(name:string, value:BitMatrix<${id}, ${id}>):Struct
        finish():Result
    }
    export interface Formatter {
        alternate():boolean
        debug_struct(name:string):Struct
        debug_map():Map
        write_fmt(pattern:string, value:string|Fields, index?:VariantIdx):Result
    }
}
export function write(f:fmt.Formatter, pattern:string, value:string|Fields, index?:VariantIdx) {
    return f.write_fmt(pattern, value, index)
}
`);
  return [...head,`import {fmt, Debug} from "${api}"
import {FieldIdx, PackCoroutineLayout, VariantIdx} from "${abi}"
import {ErrorGuaranteed} from "${errors}"
import {IndexVec, BitMatrix, Option, bool, Variant, write} from "${api}"
import type {${macros.join(", ")}} from "${specs[0]}"
import {DefId} from "${defs}"
import {Span, Symbol} from "${span}"
import {ConstValue, SourceInfo} from "${mir}"
import {ty, CoroutineArgsExt, Ty} from "${api}"
import {${id}} from "${index.path}"
export {${id}}
import * as make from "${api}"`,
    saved.code,layout.code,...comments,debug.code,qualifiers.code,...enums.map(e=>e.code),tail.code,...notes(Infinity),""].join("\n");
}

// Read-only views of MIR values from a borrowed codegen context. Project
// only the fields tested by the source patterns. The type and register
// layout queries are methods on that same caller-supplied context.
import {ensure} from "./body-inputs";
import {indexedVector} from "./collection-types";
import {parts} from "./item-syntax";
import {find,same} from "./query-contract";
import {decl,formals,members} from "./receiver-types";
import {recordFields,typeName} from "./record-fields";
import {attributes,type RecordBinding,type RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";

function field(b:RecordBinding,key:string,pattern:string,vis="pub"){
  const {row}=decl(b),open=row.indexOf("{",formals(b).end);
  const m=recordFields(row.slice(open+1,-1),
    a=>["type_foldable(identity)","type_visitable(ignore)"].includes(a.join(""))).get(key);
  ensure(m&&m.vis===vis&&!m.initial&&shape(m.type,pattern),"unverified field "+b.name+"."+key);
}
function cases(b:RecordBinding,schema:Record<string,string>){
  const {row}=decl(b),open=formals(b).end;
  ensure(b.kind==="enum"&&row[open]==="{"&&groupEnd(row,open)===row.length,"expected enum "+b.name);
  const names=new Set<string>();
  for(const entry of parts(row.slice(open+1,-1))){
    const at=attributes(entry).end,tag=typeName(entry[at]);
    ensure(!names.has(tag),"duplicate "+tag);
    if(Object.hasOwn(schema,tag))
      ensure(shape(entry.slice(at+1),schema[tag]),"invalid payload "+tag);
    names.add(tag);
  }
  ensure(Object.keys(schema).every(k=>names.has(k)),"missing "+b.name+" variant");
  return [...names].filter(n=>!Object.hasOwn(schema,n)).map(n=>JSON.stringify(n)).join(" | ")||"never";
}

export function assignmentInputs(ctx:RecordIndex){
  const s=ctx.scope,cx=find(s,"FunctionCx"),ty=find(s,"Ty"),local=find(s,"Local"),body=find(s,"Body");
  const kind=find(s,"rustc_middle::mir::StatementKind"),assign=s.variant(["Assign"]),rv=find(s,"Rvalue");
  const vec=find(s,"IndexVec");
  ensure(assign?.name===kind.name&&assign.owner===kind.owner&&assign.variant==="Assign"&&
    local.indexType&&indexedVector(vec)&&s.primitive("bool"),"unresolved assignment inputs");
  ensure(shape(decl(ty).row.slice(decl(ty).start),"struct Ty<'tcx>(Interned<'tcx,WithCachedTypeInfo<TyKind<'tcx>>>);"),
    "unexpected interned type");
  ensure(vec.owner.source().implementations.some(({row,start})=>shape(row.slice(start),`impl<I:Idx,T> FromIterator<T> for IndexVec<I,T>{
      #[inline] fn from_iter<J>(iter:J)->Self where J:IntoIterator<Item=T>,{
        IndexVec::from_raw(Vec::from_iter(iter))
      }
    }`)),"unverified IndexVec collection");
  const owner=cx.owner;
  field(cx,"mir","&'tcx Body<'tcx>","crate");
  same(owner,"Ty",ty);same(owner,"Body",body);
  ensure(owner.prelude("Option")&&owner.find(["Type"])?.owner.registry?.startsWith("cranelift-codegen-"),
    "unresolved codegen type");
  const methods=new Set<string>();
  for(const {row,start} of owner.source().implementations){
    const open=row.indexOf("{",start);
    if(!shape(row.slice(start,open),"impl<'tcx> FunctionCx<'_,'_,'tcx>"))continue;
    for(const item of members(row,open)){
      const r=item.row.slice(item.start);
      if(r[0]!=="fn"||!["clif_type","clif_pair_type"].includes(r[1]))continue;
      const output=r[1]==="clif_type"?"Type":"(Type,Type)";
      ensure(item.vis==="crate"&&shape(r,`fn ${r[1]}(&self,ty:Ty<'tcx>)->Option<${output}>{${r[1]}_from_ty(self.tcx,ty)}`)
        &&find(owner,r[1]+"_from_ty").kind==="fn","unverified layout query");
      methods.add(r[1]);
    }
  }
  ensure(methods.size===2,"missing layout queries");
  field(body,"local_decls","IndexVec<Local,LocalDecl<'tcx>>");
  same(body.owner,"Local",local);same(body.owner,"IndexVec",vec);
  const declaration=find(body.owner,"LocalDecl");
  field(declaration,"ty","Ty<'tcx>");same(declaration.owner,"Ty",ty);
  field(body,"basic_blocks","BasicBlocks<'tcx>");
  const blocks=find(body.owner,"BasicBlocks"),data=find(blocks.owner,"BasicBlockData");
  ensure(blocks.owner.source().implementations.some(({row,start})=>shape(row.slice(start),`impl<'tcx> std::ops::Deref for BasicBlocks<'tcx>{
      type Target=IndexSlice<BasicBlock,BasicBlockData<'tcx>>;
      #[inline] fn deref(&self)->&IndexSlice<BasicBlock,BasicBlockData<'tcx>>{&self.basic_blocks}
    }`)),"unverified block indexing");
  field(data,"statements","ThinVec<Statement<'tcx>>");
  const statement=find(data.owner,"Statement");
  field(statement,"kind","StatementKind<'tcx>");same(statement.owner,"StatementKind",kind);
  const place=find(rv.owner,"Place");
  same(kind.owner,"Place",place);same(kind.owner,"Rvalue",rv);
  field(place,"local","Local");same(place.owner,"Local",local);
  const statements=cases(kind,{Assign:"(Box<(Place<'tcx>,Rvalue<'tcx>)>)"});
  const values=cases(rv,{Ref:"(Region<'tcx>,BorrowKind,Place<'tcx>)",RawPtr:"(RawPtrKind,Place<'tcx>)"});
  return `import { CollectedIndexVec as IndexVec, type bool } from "@rc2ts/collections";
export { IndexVec, type bool };
export type Local = number;
export type Ty<T> = readonly [T];
export interface Place { readonly local: Local }
export type Rvalue =
    | { tag: "Ref" | "RawPtr"; place: Place }
    | { tag: ${values} };
export type StatementKind =
    | { tag: "Assign"; pair: readonly [Place, Rvalue] }
    | { tag: ${statements} };
export function Assign(k: StatementKind) { return "pair" in k && k.tag === "Assign" ? k.pair : null; }
export const Rvalue = {
    Ref(r: Rvalue) { return "place" in r && r.tag === "Ref" ? r.place : null; },
    RawPtr(r: Rvalue) { return "place" in r && r.tag === "RawPtr" ? r.place : null; },
};
interface Slice<T> { iter(): readonly T[] }
interface BasicBlockData { readonly statements: Slice<{ readonly kind: StatementKind }> }
export interface FunctionCx<T> {
    readonly mir: {
        readonly local_decls: IndexVec<Local, { readonly ty: Ty<T> }>;
        readonly basic_blocks: Slice<BasicBlockData>;
    };
    clif_type(ty: Ty<T>): { is_some(): bool };
    clif_pair_type(ty: Ty<T>): { is_some(): bool };
}
`;
}

// Borrowed list implementations and the blanket local-type forwarding
// macro. Emit dictionaries in invocation order, with explicit key types.
import {bind,inside,print,read} from "./choice-head";
import {attributeComment} from "./item-attributes";
import {top} from "./fragment";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {expandImports,importRules} from "./macro-imports";
import type {RecordIndex} from "./record-index";
import {typeName} from "./record-fields";
import {arenaReferences,verifyDecoder,verifyElement} from "./reference-inputs";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";

const target=(r:Row)=>r.join("").replaceAll("::",".").replaceAll("'tcx","tcx").replace("()","void");
const aliases=new Map([
  ["Ty","Ty"],["BoundVariableKind","Bv"],["Const","Ct"],["Pattern","Pat"],
  ["PolyExistentialPredicate","Pred"],["Clause","Cl"],
]);
const classes=new Map([["Ty","T"],["Bv","B"],["Ct","C"],["Pat","P"],["Pred","E"],["Cl","L"]]);
function header(t:Row){
  let pos=groupEnd(t,top(t,"{"));
  const a=read(t.slice(0,pos),`
    #[diagnostic::on_unimplemented(note=@@msg)]
    pub trait @trait<'tcx>:PointeeSized{
      fn decode(@d:&mut impl TyDecoder<'tcx>)->&'tcx Self;
    }`);
  const impls=[];
  while(t[pos]==="impl"){
    const end=groupEnd(t,top(t,"{",pos));
    const b=read(t.slice(pos,end),`
      impl<'tcx> @trait<'tcx> for @@@list {
        fn decode(@arg:&mut impl TyDecoder<'tcx>)->&'tcx Self{
          let @len=@arg.read_usize();
          @arg.interner().@mk@@call
        }
      }`,a);
    need(!["range","Decodable"].includes(b.arg[0])&&!["range","Decodable",b.arg[0]].includes(b.len[0]),"decoder shadow");
    const call=parts(inside(b.call,"("),true);
    need(call.length===1,"single list iterator");
    const expr=read(call[0],`(0..@len).map::<@@@params(|_|Decodable::decode(@arg))`,b);
    need(expr.params.at(-1)===">","map type arguments");
    const params=parts(expr.params.slice(0,-1));
    need(params.length===2&&params[1].join("")==="_","map type arguments");
    b.element=params[0];
    impls.push(b);
    pos=end;
  }
  const m=read(t.slice(pos),"macro_rules! @rule @@body @rule! @@call",a);
  const rules=importRules(inside(m.body),true);
  const refs=parts(inside(m.call)).map(arg=>{
    const ty=read(arg,"&'tcx @@@ty").ty;
    const result=expandImports(rules,[...arg,","]);
    need(result,"forwarding expansion");
    return read(result,`impl<'tcx,@D:TyDecoder<'tcx>>Decodable<@D>for &'tcx @@@ty{
      fn decode(@decoder:&mut @D)->Self{@trait::decode(@decoder)}
    }`,{trait:a.trait,ty});
  });
  need(impls.length&&refs.length,"reference implementations");
  return {a:m,impls,refs,note:attributeComment(t.slice(0,t.indexOf("pub")))};
}

const types=`export interface Decodable<L,T>{decode(d:TyDecoder<L>):T}
interface Value<K,L>{readonly kind:K;readonly value:L}
export type Ty<L>=Value<"Ty",L>;
export namespace mir {type Body<L>=Value<"Body",L>}
export namespace traits {
    type ImplSource<L,N>=Value<"ImplSource",L>&{readonly nested:readonly N[]};
    namespace specialization_graph {type Graph=Value<"Graph",unknown>}
}
export namespace ty {
    type TypeckResults<L>=Value<"TypeckResults",L>;
    type List<T>=readonly T[];
    type ListWithCachedTypeInfo<T>={
        readonly header:{readonly flags:number;readonly outer_exclusive_binder:number};
        readonly values:List<T>;
    };
    type Binder<L,T=Value<"ExistentialPredicate",L>>={
        readonly value:T;readonly bound_vars:List<BoundVariableKind<L>>;
    };
    type PolyExistentialPredicate<L>=Binder<L>;
    type BoundVariableKind<L>=Value<"BoundVariableKind",L>;
    type Pattern<L>=Value<"Pattern",L>;
    type Const<L>=Value<"Const",L>;
    type Clause<L>=Value<"Clause",L>;
}
type Items<T>=IterableIterator<T>;
`;

export function referenceLists(tokens:Row,get:()=>RecordIndex){
  if(!["TyDecoder","Decodable","PointeeSized","read_usize","macro_rules"].every(k=>tokens.includes(k)))return;
  const {a,notes,d,impls,refs,emit,note}=visitorSource(tokens,header);
  const ctx=get(),s=ctx.scope;
  const interner=verifyDecoder(s,d),arena=arenaReferences(s,a.trait[0]);
  const elements=new Map<string,string>(),input=new Map<string,string>(),methods=new Map<string,string>(),locals=new Map<string,string>();
  const trait=typeName(a.trait[0]),rule=typeName(a.rule[0]);
  need(!["Decodable","D","range","refs","T","Self","Inputs","TyDecoder","tcx"].includes(trait)&&
    !["Decodable","D","refs","range","TyDecoder",trait,...classes.values()].includes(rule)&&![...classes.values()].includes(trait),"decoder name collision");
  const intro=notes(0,"pub");
  const blocks=impls.map(b=>{
    need(b.list.at(-1)===">","outer list");
    const m=read(b.list.slice(0,-1),"ty::@listName<@@@item");
    const k=(bind(m.item,"@key<'tcx>")??read(m.item,"ty::@key<'tcx>")).key[0];
    const alias=aliases.get(k),list=target(b.list),raw=m.item.join(""),key=b.mk[0];
    need(alias&&!locals.has(list)&&raw===(k==="Ty"?"":"ty::")+k+"<'tcx>","list item");
    const cached=m.listName[0]==="ListWithCachedTypeInfo";
    need((cached&&k==="Clause")||(!cached&&m.listName[0]==="List"),"list header");
    const binder=k==="PolyExistentialPredicate";
    need(b.element.join("")===(binder?"ty::Binder<'tcx,_>":raw),"map item type");
    const value=binder?"ty.Binder<tcx>":target(m.item);
    const targetTy=binder||cached?raw.slice(4):raw;
    const ret=cached?"Clauses<'tcx>":"&'tcx List<"+targetTy+">";
    signature(interner,"pub fn "+key+"<I,T>(self,iter:I)->T::Output where I:Iterator<Item=T>,T:CollectAndApply<"+
      targetTy+","+ret+(binder?",":"")+">,");
    verifyElement(s,k);
    locals.set(list,alias);
    methods.set(key,"    "+typeName(key)+"(iter:Items<"+value+">):"+list+";");
    elements.set(alias,"Decodable<tcx,"+value+">");
    return notes(0,"impl")+print(b,`class ${classes.get(alias)}<tcx> extends @trait<tcx, ${list}> {
    decode(@arg: TyDecoder<tcx>) {
        let @len = @arg.read_usize();
        return @arg.interner().@mk(
            range(@len).map<${value}>(_ => @arg.${alias}.decode(@arg))
        );
    }
}`);
  });
  const docs=notes(0,"macro_rules"),head=refs[0];
  const invocation=notes(0,a.rule[0],"!");
  const ids=new Set<string>();
  const rows=refs.map(r=>{
    need(r.decoder[0]===head.decoder[0]&&r.decoder[0]!==trait,"inconsistent decoder");
    const name=target(r.ty);
    need(!ids.has(name),"duplicate decoding target");ids.add(name);
    const alias=locals.get(name);
    let key=alias,src=alias?"new "+classes.get(alias)+"()":"";
    if(!src){
      const p=bind(r.ty,"mir::@id<'tcx>")??bind(r.ty,"traits::@id<'tcx,()>")??
        bind(r.ty,"traits::specialization_graph::@id")??read(r.ty,"ty::@id<'tcx>");
      key=p.id[0]==="ImplSource"?"Impl":p.id[0]==="TypeckResults"?"Results":p.id[0];
      need(["mir.Body<tcx>","traits.ImplSource<tcx,void>","traits.specialization_graph.Graph","ty.TypeckResults<tcx>"].includes(name)&&
        !input.has(key),"unsupported arena input");
      arena(r.ty);
      input.set(key,trait+"<tcx,"+name+">");
      src="d."+key;
    }
    return notes(8,"&")+"        "+key+": D<tcx, "+name+">("+src+"),";
  });
  need([...locals.keys()].every(k=>ids.has(k)),"unexported local implementation");
  const spec=ctx.inputs(s,'import type {'+trait+'} from "./'+s.id.split("::").at(-1)+'";\n'+types+
    "export interface TyDecoder<tcx>{\n    read_usize():bigint;\n    interner():Interner<tcx>;\n"+
    [...elements].map(([key,v])=>"    readonly "+key+":"+v+";").join("\n")+"\n}\n"+
    "export interface Interner<tcx>{\n"+[...methods.values()].join("\n")+"\n}\nexport interface Inputs<tcx>{\n"+
    [...input].map(([key,v])=>"    "+key+":"+v+";").join("\n")+"\n}\n");
  // After expansion each macro body forwards its sole argument to
  // RefDecodable.decode without adaptation. Use structural subtyping to
  // preserve the receiver and select the same method at call time.
  return 'import { range } from "@rc2ts/host";\nimport type { Decodable, TyDecoder, ty, Ty, Inputs, mir, traits } from '+
    JSON.stringify(spec)+';\n\n'+intro+note+"\n"+emit`export abstract class @trait<tcx, Self> {
    abstract decode(@d: TyDecoder<tcx>): Self;
}

${blocks.join("\n\n")}

${docs}function @rule<tcx, T>(@trait: @trait<tcx, T>): Decodable<tcx, T> {
    return @trait
}

${invocation}export function refs<tcx>(d: Inputs<tcx>) {
    const D = @rule;
    return {
${rows.join("\n")}
${notes(8)}    };
}
`;
}

import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {decl} from "./receiver-types";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";

export function trivialInputs(ctx:RecordIndex,types:Row[],lifting:Row[],i:string){
  const {scope}=ctx;
  function trait(path:string){
    const b=scope.find(["crate",...path.split("::")]);
    need(b?.kind==="trait"&&b.owner.local&&b.name===path.split("::").at(-1),"trait "+path);
    return b;
  }
  const interner=trait("Interner"),fold=trait("TypeFoldable"),visit=trait("TypeVisitable"),result=trait("VisitorResult");
  const fallible=trait("FallibleTypeFolder"),folder=trait("TypeFolder"),visitor=trait("TypeVisitor");
  const generic=trait("GenericTypeVisitable"),lift=trait("lift::Lift");
  need(scope.prelude("Ok")&&scope.find(["std","result","Result"])?.external==="core::result::Result"&&
    [fold,visit].every(b=>sameBinding(b.owner.find(["Interner"]),interner))&&
    sameBinding(fold.owner.find(["FallibleTypeFolder"]),fallible)&&sameBinding(fold.owner.find(["TypeFolder"]),folder)&&
    sameBinding(visit.owner.find(["TypeVisitor"]),visitor)&&sameBinding(visitor.owner.find(["VisitorResult"]),result),
    "traversal type identities");
  signature(fold.owner,"fn try_fold_with<F:FallibleTypeFolder<I>>(self,folder:&mut F)->Result<Self,F::Error>;");
  signature(fold.owner,"fn fold_with<F:TypeFolder<I>>(self,folder:&mut F)->Self;");
  signature(folder.owner,"pub trait TypeFolder<I:Interner>:Sized{fn cx(&self)->I;");
  signature(fallible.owner,"pub trait FallibleTypeFolder<I:Interner>:Sized{type Error;fn cx(&self)->I;");
  signature(visit.owner,"fn visit_with<V:TypeVisitor<I>>(&self,visitor:&mut V)->V::Result;");
  signature(visitor.owner,"type Result: VisitorResult");
  signature(result.owner,"pub trait VisitorResult{type Residual;fn output()->Self;");
  signature(generic.owner,"trait GenericTypeVisitable<V>{fn generic_visit_with(&self,visitor:&mut V);}");
  signature(lift.owner,"pub trait Lift<I>:std::fmt::Debug{type Lifted:std::fmt::Debug;fn lift_to_interner(self,cx:I)->Self::Lifted;}");
  const fields:Row=[],paths=new Set<string>();
  for(const p of types){
    const name=p.join("");
    let actual=name,t:string;
    if(name==="()")t="undefined";
    else if(p.length===1){
      need(scope.primitive(name)&&/^(bool|[iu](?:8|16|32|64|128|size))$/.test(name),"primitive");
      t=name==="bool"?"boolean":/64|128|size/.test(name)?"bigint":"number";
    }else{
      need(p.length%2&&p.every((s,n)=>n%2?s==="::":s==="crate"||typeName(s)===s),"atomic path");
      const b=scope.find(p.filter((_,n)=>!(n%2)));
      need(b&&b.owner.local&&["enum","struct"].includes(b.kind),"concrete atomic type "+name);
      const source=b.owner.source().items.get(b.name)??b.expandedDeclaration??b.expandedRecord;
      need(!source||source.row[source.start+2]!=="<","missing receiver parameters");
      actual=b.owner.id+"::"+b.name;
      t="{readonly [rust]: "+JSON.stringify(actual)+"}";
    }
    need(!paths.has(actual),"overlapping blanket implementations");
    paths.add(actual);fields.push("        "+JSON.stringify(name)+": "+t+";");
  }
  const arg=lifting[0],m=shape(arg,"crate::@name<"+i+">");
  need(lifting.length===1&&m,"one interner-bound struct");
  const def=scope.find(["crate",m.name]);
  need(def?.kind==="struct"&&def.name===m.name&&sameBinding(def.owner.find(["Interner"]),interner),"lifted type");
  const d=decl(def),p=shape(d.row.slice(d.start),"struct @name<@i:Interner>{pub @a:@i::@x,pub @b:@i::@y,}",{name:m.name});
  need(p&&p.a!==p.b&&p.x!==p.y,"interner associated fields");
  for(const k of [p.x,p.y])signature(interner.owner,"type "+k+":");
  return ctx.inputs(scope,`import type { Result } from "@rc2ts/host";
declare const rust: unique symbol;
export namespace crate {
    interface Inputs {
${fields.join("\n")}
    }
    type Type = keyof Inputs;
    type Ty<T extends Type> = Inputs[T];
    interface Interner { readonly ${p.x}: {}; readonly ${p.y}: {} }
    type Lift = ${JSON.stringify(arg.join(""))};
    type Lifted<T extends Lift,I extends Interner> = T extends Lift ? { ${p.a}: I["${p.x}"], ${p.b}: I["${p.y}"] } : never;
    namespace lift {
        interface Lift<I extends Interner,T extends crate.Lift> {
            lift_to_interner(self:Lifted<T,I>,cx:I):Lifted<T,I>;
        }
    }
    interface FallibleTypeFolder<I>{cx():I;readonly Error:{}}
    interface TypeFolder<I>{cx():I}
    interface VisitorResult<R>{output():R}
    interface TypeVisitor<I>{readonly Interner:I;readonly Result:{}|void|null;readonly VisitorResult:VisitorResult<this["Result"]>}
    interface TypeFoldable<I,T extends Type>{
        try_fold_with<S extends Ty<T>,F extends FallibleTypeFolder<I>>(self:S,_:F):Result<S,F["Error"]>;
        fold_with<S extends Ty<T>,F extends TypeFolder<I>>(self:S,_:F):S;
    }
    interface TypeVisitable<I,T extends Type>{
        visit_with<F extends TypeVisitor<I>>(self:Ty<T>,visitor:F):F["Result"];
    }
    interface GenericTypeVisitable<V,T extends Type>{generic_visit_with(self:Ty<T>,visitor:V):void}
}
`);
}

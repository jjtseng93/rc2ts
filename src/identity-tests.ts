// A transparent borrowed handle with ptr::eq can use JS object identity.
// Keep the payload a distinct allocation even when all scalar fields match.
// This rule does not turn a general Eq implementation into Object.is.
import {implementationItems} from "./associated-impl-syntax";
import {bind,inside,read} from "./choice-head";
import {groups,parts} from "./fragment";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {typedIntegerText} from "./package-constants";
import {stringToken} from "./record-code";
import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {variable} from "./sequence-expr";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

function pointerEquality(owner:RecordScope,name:string){
  const d=owner.source().items.get(name);
  need(d?.vis==="pub","borrowed tuple");
  const a=read(d.row.slice(d.start),`struct ${name}<'@life, @T>(pub &'@life @T, pub @private::@zst);`);
  const module=a.private[0],marker=a.zst[0],zst=owner.find([module,marker]);
  need(zst?.kind==="struct"&&zst.owner.id===owner.id+"::"+module&&zst.name===marker,"private zero-sized marker");
  const item=zst.owner.inlineSource?.(owner)?.items.get(marker);
  need(item?.vis==="pub"&&shape(item.row.slice(item.start),"struct "+marker+";"),"marker must have no data");
  need(owner.prelude("PartialEq")&&owner.prelude("Eq"),"standard equality traits");
  const {tokens}=owner.source();
  function implementation(first:string,body:string){
    const found=groups(tokens,"impl",first).filter(g=>g.head.includes(name)&&
      (first!==name||!g.head.includes("for")));
    const head=first===name?"":first+" for ";
    const matches=found.flatMap(g=>{
      const spec=`impl<'@lt,@P> ${head}${name}<'@lt,@P> { ${body} }`;
      const result=bind(g.tokens,spec)??bind(g.tokens,spec.replace("{ #[inline] ","{ "));
      return result?[result]:[];
    });
    need(matches.length===1,"expected "+first+" for borrowed tuple "+name);
    return matches[0];
  }
  implementation(name,`#[inline] pub const fn new_unchecked(@v:&'@lt @P)->Self{${name}(@v,${module}::${marker})}`);
  const test=implementation("PartialEq","#[inline] fn eq(&self,@rhs:&Self)->bool{@ptr::eq(self.0,@rhs.0)}");
  const eq=owner.find([test.ptr[0],"eq"]);
  need(eq?.kind==="fn"&&eq.name==="eq"&&eq.owner.id==="core::ptr","standard pointer equality");
  implementation("Eq","");
}

export function identityTests(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["PartialEq","new_unchecked","test","panic"].every(v=>tokens.includes(v)))return;
  const plan=implementationItems(tokens,["struct","impl","fn"]);
  if(!plan||plan.items.length<4)return;
  const [decl,cmp,eq,...tests]=plan.items,uses=plan.groups.flat();
  const tuple=bind(decl.d.row.slice(decl.d.start),"struct @name(@scalar);");
  if(!tuple||cmp.kind!=="impl"||eq.kind!=="impl"||uses.length!==1)return;
  const id=variable(tuple.name[0]),scalar=tuple.scalar[0],u=uses[0];
  if(!/^(u8|u32|i32)$/.test(scalar))return;
  need(!decl.d.vis&&decl.d.attrs.every(x=>shape(x,"derive(Debug)")||shape(x,"allow(unused)")),"tuple attributes");
  const method=read(cmp.d.row,`impl PartialEq for ${id}{
    fn eq(&self,@other:&Self)->bool{panic!(@@reason);}
  }`);
  read(eq.d.row,`impl Eq for ${id}{}`);
  const msg=stringToken(method.reason[0]),other=variable(method.other[0]);
  need(msg!==undefined&&!/[{}]/.test(msg)&&other!=="Error","literal panic");
  const index=resolve.recordIndex(),s=index.scope;
  const reserved=new Set(["assert_eq","assert_ne","Error","bool",scalar,"undefined","Object"]);
  const checks=new Set<string>(),out:Row=[],calls:Row=[];
  function reserve(name:string){
    need(!reserved.has(name),"duplicate name "+name);reserved.add(name);
    return name;
  }
  reserve(id);
  out.push(...plan.notes(decl.at+decl.d.row.length),`class ${id} {
    constructor(readonly v0:${scalar}){}`,...plan.notes(eq.at),
    `    eq(${other}:${id}):bool { throw Error(${JSON.stringify(msg)}); }`,"}");
  let ref="";
  for(const entry of tests){
    const d=entry.d,h=read(d.row,"#[test] fn @name() @@body"),name=reserve(variable(h.name[0]));
    const locals=new Map<string,"object"|"ref">(),body=inside(h.body);
    let cursor=entry.at+d.row.length-h.body.length+1;
    out.push("",...plan.notes(cursor),`export function ${name}(){`);
    need(body.at(-1)===";","unterminated test statement");
    for(const row of parts(body,";")){
      cursor+=row.length+1;
      const value=bind(row,`let @v = ${id}(@@n)`);
      const handle=bind(row,"let @v = @ref::new_unchecked(&@arg)");
      if(value||handle){
        const v=variable((value??handle)!.v[0]);
        need(!reserved.has(v)&&!locals.has(v),"shadowed local "+v);
        if(value){
          const n=typedIntegerText(value.n[0],scalar);
          need(n!==undefined,"invalid "+scalar+" value");
          locals.set(v,"object");
          out.push(`    let ${v} = new ${id}(${n});`);
        }else if(handle){
          const arg=handle.arg[0],alias=variable(handle.ref[0]);
          need(locals.get(arg)==="object"&&!locals.has(alias)&&v!==alias,"missing tuple or shadowed constructor");
          if(!ref){
            const b=s.find([alias]),imported=s.find(u.glob?[...u.path,alias]:u.path);
            need(b?.kind==="struct"&&b.owner.local&&b.owner!==s&&imported&&sameBinding(b,imported)&&
              (u.glob||u.local===alias),"unresolved handle");
            pointerEquality(b.owner,b.name);
            ref=reserve(alias);
          }
          need(alias===ref,"inconsistent handle");
          locals.set(v,"ref");
          out.push(`    let ${v} = ${alias}.new_unchecked(${arg});`);
        }
      }else{
        const assertion=read(row,"@check!(@left,@right)"),check=assertion.check[0],left=assertion.left[0],right=assertion.right[0];
        need((check==="assert_eq"||check==="assert_ne")&&locals.get(left)==="ref"&&locals.get(right)==="ref","expected handle comparison");
        checks.add(check);
        out.push(`    ${check}(${left}, ${right});`);
      }
      out.push(...plan.notes(cursor+1).map(t=>"    "+t));
    }
    out.push("}");
    calls.push("    "+name+"();");
  }
  need(ref&&checks.size&&resolve.standardPrelude?.([],["test","PartialEq","Eq","panic",scalar,"bool",...checks],u.glob?uses:[]),"standard comparisons");
  const asserts=[...checks].map(k=>`export function ${k}(a:object,b:object){
    if(a${k==="assert_eq"?"!==":"==="}b)throw Error("${k} failed: object identity");
}`);
  index.provide(s,"api",`export type {bool,${scalar}} from "@rc2ts/compat";
${asserts.join("\n")}
// The verified zero-sized marker needs no storage. Preserve the reference itself.
export const ${ref}={new_unchecked<T extends object>(value:T):T{return value;}};
`);
  return [`import {${[ref,...checks,scalar,"bool"].join(", ")}} from "${index.relative(s,"api")}";`,"",
    ...out,...plan.notes(Infinity),"","if(import.meta.main){",...calls,"}",""].join("\n");
}

// One named id per variant. Match the two consumers against the same
// declaration and derive the From conversion from the foreign impl.
import {basename} from "node:path";
import {bind,inside,read} from "./choice-head";
import {definition,distinct} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {arms} from "./query-patterns";
import {stringToken} from "./record-code";
import {memberName,typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

function entries(row:Row){
  const d=read(row,"pub enum @name<I:Interner>@@body"),fields=new Map<string,string>();
  for(const item of parts(inside(d.body))){
    const m=read(item,"@name{def_id:I::@type}");
    const name=typeName(m.name[0]);
    need(!fields.has(name)&&!["__proto__","constructor","into"].includes(name),"enum id");
    fields.set(name,typeName(m.type[0]));
  }
  return fields;
}

export function aliasHeader(scope:RecordScope,name:string){
  let d;
  try{d=scope.source().items.get(name)}catch(e){if(e instanceof SyntaxError)return;throw e;}
  if(d?.vis!=="pub"||d.row[d.start]!=="enum"||!bind(d.row.slice(d.start),"enum @name<I:Interner>@@body"))return;
  let fields;
  try{fields=entries(d.row.slice(d.start-1))}catch{return}
  return "export type "+name+"<I extends Interner> = AliasKind<I,{\n"+
    [...fields].map(([key,t])=>'    '+key+':{def_id:I["'+t+'"]},').join("\n")+"\n}>";
}
// Link an already generated generic definition only if it carries the
// original opaque identity, including all associated id types.
export function aliasBrand(code:string,scope:()=>RecordScope,name:string){
  const first="export type "+name+"<I extends Interner> = AliasKind<I,{";
  if(!code.includes(first))return false;
  const s=scope(),header=aliasHeader(s,name);
  return !!header&&code.includes("\n"+header+"\n")&&code.includes('} from "./'+basename(s.file,".rs")+'.api"\n');
}
function dispatch(row:Row,fields:Map<string,string>,prefix:string,emit:(k:string,b:Row,skip:boolean)=>string){
  const seen=new Set<string>();
  const values=arms(inside(row)).map(({patterns,body})=>{
    const skip=patterns[0].includes("..");
    const n=read(patterns[0],prefix+"::@key{"+(skip?"..":"def_id")+"}").key[0];
    need(patterns.length===1&&!seen.has(n)&&fields.has(n),"declared alias arm");
    seen.add(n);
    return emit(n,body,skip);
  });
  need(seen.size===fields.size,"all alias arms");
  return values;
}
export function aliasArms(ctx:RecordIndex,row:Row,constructor:Row,uses:Row){
  const s=ctx.scope,fields=entries(row),header=aliasHeader(s,"AliasConstKind");
  const api=ctx.relative(s,"api"),cx=definition(s,"Interner","trait","rustc_type_ir::interner");
  need(header&&header.includes("AliasConstKind<")&&header.split("\n").length===fields.size+2&&
    [...fields].every(([k,t])=>header.includes(k+':{def_id:I["'+t+'"]}')),"alias field consistency");
  const term=definition(s,"ty::AliasTermKind","enum","rustc_type_ir::term_kind");
  const d=term.source().items.get("AliasTermKind")!;
  const ids=entries(d.row.slice(d.start-1));
  const matches=term.source().implementations.filter(({row})=>bind(row.slice(0,row.indexOf("{")),
    "impl<I:Interner>From<ty::AliasConstKind<I>> for AliasTermKind<I>"));
  need(matches.length===1,"term conversion");
  const source=matches[0].row;
  const arm=read(source,`impl<I:Interner>From<ty::AliasConstKind<I>> for AliasTermKind<I>{
    fn from(@arg:ty::AliasConstKind<I>)->Self{match @arg @@body}
  }`);
  const arg=memberName(arm.arg[0]),out=new Map<string,string>();
  distinct([arg,"def_id","tag","ty","AliasTermKind"]);
  const cases=dispatch(arm.body,fields,"ty::AliasConstKind",(k,b,skip)=>{
    const name=read(b,"AliasTermKind::@name{def_id}").name[0];
    need(!skip&&ids.get(name)===fields.get(k),"converted alias id");
    out.set(name,ids.get(name)!);
    return "        case ty.AliasConstKind."+k+":return AliasTermKind."+name+"({def_id})";
  });
  const code=`import {ty, Interner, AliasTermKind} from "${api}"
export function from<I extends Interner>(${arg}:ty.AliasConstKind<I>):AliasTermKind<I>{
    const {tag,def_id}=${arg};switch(tag){
${cases.join("\n")}
    }
}
`;
  checkSimilarity(term.id+"::from",source.join(" "),code);
  ctx.provide(term,"from",code);

  const build=read(constructor,`impl<I:Interner>AliasConst<I>{
    #[inline] pub fn new(@cx:I,kind:AliasConstKind<I>,args:I::GenericArgs)->AliasConst<I>{
      if cfg!(debug_assertions){@cx.debug_assert_alias_term_args_compatible(kind.into(),args);}
      AliasConst{kind,args,_use_alias_new_instead:()}
    }
    pub fn @getter(self,@cx:I)->ty::Unnormalized<I,I::Ty>{
      let def_id=match self.kind @@body;
      @cx.type_of(def_id).instantiate(@cx,self.args)
    }
  }`);
  const interner=memberName(build.cx[0]),get=memberName(build.getter[0]);
  distinct([interner,"kind","args","def_id","self","ty","_use_alias_new_instead","debug_assertions","Error"]);
  const getId=dispatch(build.body,fields,"ty::AliasConstKind",(k,b,skip)=>{
    const head="                case ty.AliasConstKind."+k+":";
    if(skip){
      const msg=stringToken(read(b,"panic!(@@s)").s[0]);
      need(msg&&!/[{}]/.test(msg),"literal panic");
      return head+"throw Error("+JSON.stringify(msg)+")";
    }
    read(b,"def_id.into()");
    return head+"def_id=self.kind.def_id.into();break";
  });
  const c=read(uses,`impl<I:Interner> AliasConstKind<I>{
    pub fn @direct(self,@cx:I)->bool{@cx.is_direct_const(self)}
    pub fn @span(self,@cx:I)->I::Span{match self @@body}
  }`,{cx:[interner]});
  distinct([c.direct[0],c.span[0]]);
  const getSpan=dispatch(c.body,fields,"AliasConstKind",(k,b,skip)=>{
    need(!skip,"bound id");
    read(b,interner+".def_span(def_id.into())");
    return "                case AliasConstKind."+k+":{let {def_id}=self;return "+interner+".def_span(def_id.into())}";
  });
  const assoc=[...new Set(fields.values())];
  for(const t of assoc)signature(cx,"type "+t+":SpecificDefId<Self>");
  return {header,associate:assoc,fields,outputs:out,path:ctx.relative(term,"from"),
    constructor:`export function implAliasConst<I extends Interner>(){
    return {
        new(${interner}:I,kind:AliasConstKind<I>,args:I["GenericArgs"]):AliasConst<I>{
            if(debug_assertions){
                ${interner}.debug_assert_alias_term_args_compatible(kind.into(),args)
            }
            return {kind,args,[_use_alias_new_instead]:undefined}
        },
        ${get}(self:AliasConst<I>,${interner}:I):ty.Unnormalized<I,I["Ty"]>{
            let def_id
            switch(self.kind.tag){
${getId.join("\n")}
            }
            return ${interner}.type_of(def_id).instantiate(${interner},self.args)
        }
    }
}`,
    methods:`export function implAliasConstKind<I extends Interner>(){
    return {
        ${c.direct[0]}(self:AliasConstKind<I>,${interner}:I):boolean{
            return ${interner}.is_direct_const(self)
        },
        ${c.span[0]}(self:AliasConstKind<I>,${interner}:I):I["Span"]{
            switch(self.tag){
${getSpan.join("\n")}
            }
        }
    }
}`};
}

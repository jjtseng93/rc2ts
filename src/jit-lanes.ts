// Replay the scalar part of the linked metadata generator. The public
// declaration alone (an include! in OUT_DIR) does not establish the bits.
// Keep generated constants tied to the build dependency's lock workspace.
import {ensure} from "./body-inputs";
import type {Row} from "./item-syntax";
import type {RecordScope} from "./record-index";
import {groupEnd,rustTokens} from "./rust";

export function source(scope:RecordScope|undefined){
  const row=scope?.packageTokens?.();
  ensure(row,"missing registry source");
  return row;
}
function at(row:Row,syntax:string){
  const expected=rustTokens(syntax);
  return row.findIndex((v,i)=>v===expected[0]&&expected.every((word,j)=>row[i+j]===word));
}
export function requireCode(row:Row,syntax:string){
  const i=at(row,syntax);
  ensure(i>=0,"unverified code generator: "+syntax);
  return i+rustTokens(syntax).length;
}

export function laneTypes(scope:RecordScope,lane:string){
  const type=scope.find(["Type"]),owner=type?.owner;
  ensure(type?.kind==="struct"&&type.name==="Type"&&owner&&owner.registry?.startsWith("cranelift-codegen-")&&
    owner===scope.find(["types","INVALID"])?.owner,"missing linked type module");
  const ir=source(owner);
  requireCode(ir,"pub struct Type(u16);");
  requireCode(ir,'include!(concat!(env!("OUT_DIR"),"/types.rs"));');
  const input=owner.buildInput?.("cranelift_codegen_meta");
  ensure(input&&input.provider.registry?.startsWith("cranelift-codegen-meta-"),"missing linked metadata package");
  const {script,provider}=input;
  requireCode(script,"use cranelift_codegen_meta as meta;");
  requireCode(script,'let out_dir = env::var("OUT_DIR")');
  requireCode(script,"meta::generate(&isas,&out_dir,&isle_dir)");
  const root=source(provider);
  requireCode(root,"generate_rust_for_shared_defs(&shared_defs,isas,out_dir)?;");
  requireCode(root,'gen_types::generate("types.rs",out_dir)?;');
  const gen=source(provider.child("gen_types"));
  requireCode(gen,"emit_types(&mut fmt);fmt.write(filename,out_dir)?;");
  requireCode(gen,"for ty in cdsl_types::ValueType::all_lane_types().map(cdsl_types::ValueType::from) {emit_type(&ty,fmt);}");
  requireCode(gen,'let name=ty.to_string().to_uppercase();let number=ty.number();fmt.doc_comment(&ty.doc());');
  requireCode(gen,'fmtln!(fmt,"pub const {}: Type = Type({:#x});\\n",name,number);');
  const cdsl=source(provider.child("cdsl")?.child("types"));
  const shared=source(provider.child("shared")?.child("types"));
  requireCode(cdsl,"use cranelift_codegen_shared::constants;");
  requireCode(cdsl,"use crate::shared::types as shared_types;");
  requireCode(cdsl,"pub fn all_lane_types()->LaneTypeIterator{LaneTypeIterator::new()}");
  requireCode(cdsl,"ValueType::Lane(l)=>l.number(),");
  requireCode(cdsl,"ValueType::Lane(l)=>l.fmt(f),");
  requireCode(cdsl,"ValueType::Lane(lane)");
  const base=provider.find(["cranelift_codegen_shared","constants","LANE_BASE"]);
  ensure(base&&base.kind==="const"&&base.owner.registry?.startsWith("cranelift-codegen-shared-"),"missing shared lane base");
  const constants=source(base.owner),offset=requireCode(constants,"pub const LANE_BASE:u16=");
  const start=Number(constants[offset]);
  ensure(Number.isSafeInteger(start)&&start>=0&&constants[offset+1]===";","invalid lane base");
  const arms=requireCode(cdsl,"pub fn number(self)->u16{constants::LANE_BASE + match self {");
  const end=groupEnd(cdsl,arms-1)-1,values=new Map<string,number>();
  for(let i=arms;i<end;){
    const kind=cdsl[i+2],name=cdsl[i+8];
    ensure(kind==="Int"||kind==="Float","unknown scalar lane");
    const prefix=kind==="Int"?"i":"f",iter=kind.toLowerCase()+"_iter";
    requireCode(cdsl,"LaneType::"+kind+'(_)=>write!(f,"'+prefix+'{}",self.lane_bits()),');
    requireCode(cdsl,"LaneType::"+kind+"(ref "+prefix+")=>*"+prefix+" as u64,");
    requireCode(cdsl,"let Some("+prefix+")=self."+iter+".next(){Some(LaneType::from("+prefix+"))}");
    const size=shared[requireCode(shared,name+" =")];
    ensure(/^\d+$/.test(size)&&name===prefix.toUpperCase()+size,"unverified lane width");
    requireCode(shared,"=>Some("+kind+"::"+name+"),");
    i+=requireCode(cdsl.slice(i),"LaneType::"+kind+"(shared_types::"+kind+"::"+name+")=>");
    const n=start+Number(cdsl[i++]);
    ensure(cdsl[i++]===","&&Number.isSafeInteger(n)&&n>=0&&n<=65535&&!values.has(name)&&![...values.values()].includes(n),"invalid lane offset");
    values.set(name,n);
  }
  ensure(values.has(lane),"missing scalar type "+lane);
  const scalar=[...values];
  const matches=(kind:string)=>scalar.filter(([k])=>k.startsWith(kind)).map(([,code])=>"this.code==="+code).join("||")||"false";
  return [`export class Type {
    constructor(readonly code:number){}
    eq(other:Type){return this.code===other.code;}
    is_int():boolean{return ${matches("I")};}
    is_float():boolean{return ${matches("F")};}
    bits():number{
        switch(this.code){
${scalar.map(([name,n])=>"            case "+n+": return "+name.slice(1)+";").join("\n")}
            default: throw RangeError("expected scalar lane");
        }
    }
    wider_or_equal(other:Type){return this.bits()>=other.bits();}
}`,"export const types = {",
    ...Array.from(values,([name,n])=>"    "+name+": new Type("+n+"),"),"} as const;",""].join("\n");
}

export function jitBuilder(scope:RecordScope,crate:string,id:string){
  const b=scope.find([crate,id]);
  ensure(b?.kind==="struct"&&b.name===id&&b.owner.registry?.startsWith("cranelift-jit-"),"missing registered builder");
  const code=source(b.owner);
  requireCode(code,"pub struct "+id+" {");
  requireCode(code,"symbols:HashMap<String,SendWrapper<*const u8>>,");
  requireCode(code,"pub fn symbol<K>(&mut self,name:K,ptr:*const u8)->&mut Self where K:Into<String>, "+
    "{self.symbols.insert(name.into(),SendWrapper(ptr));self}");
}

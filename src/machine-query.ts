import {bind,inside,print,read} from "./choice-head";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {itemEnd} from "./rust";
import {visitorSource} from "./visitor-source";
import {need} from "./traversal-model";
import {machineInputs} from "./machine-inputs";

// Static methods can return a complete query result, or select a field
// inside the closure. The field must agree with the annotated return type.
function queries(body:Row){
  const list:{method:string;ts:string}[]=[];
  for(let i=0;i<body.length;){
    const end=itemEnd(body,i),row=body.slice(i,end);
    const a=read(row,"pub fn @method()->@result {with(|@cx| @@@expression)}");
    const field=bind(a.expression,"@cx.target_info().@field",a)?.field[0];
    if(!field)read(a.expression,"@cx.target_info()",a);
    const slot=!field&&a.result[0]==="MachineInfo"?"m":
      field==="endian"&&a.result[0]==="Endian"?"e":
      field==="pointer_width"&&a.result[0]==="MachineSize"?"s":undefined;
    need(slot&&!list.some(x=>x.method===a.method[0]),"query projection");
    list.push({method:a.method[0],ts:print(a,`    static @method():@result{
        return with_.${slot}(@cx=>@cx.target_info()${field?"."+field:""})
    }
`)});
    i=end;
  }
  need(list.length,"query methods");
  return list;
}

function parse(row:Row){
  const a=read(row,`
    #[derive(Clone,PartialEq,Eq,Serialize)]
    pub struct MachineInfo { pub endian:Endian, pub pointer_width:MachineSize, }
    impl MachineInfo @@methods
    #[derive(Copy,Clone,PartialEq,Eq,Serialize)]
    pub enum Endian { Little, Big, }
    #[derive(Copy,Clone,PartialEq,Eq,PartialOrd,Ord,Hash,Debug,Serialize)]
    pub struct MachineSize {num_bits:usize,}
    impl MachineSize {
      #[inline(always)] pub fn @bytes(self)->usize{self.num_bits/8}
      #[inline(always)] pub fn @bits(self)->usize{self.num_bits}
      #[inline(always)] pub fn from_bits(num_bits:usize)->MachineSize{MachineSize{num_bits}}
      #[inline] pub fn @max(self)->Option<u128>{
        (self.num_bits<=128).then(||u128::MAX>>(128-self.@bits()))
      }
    }`);
  need(new Set([a.bytes[0],a.bits[0],a.max[0],"constructor","toJSON"]).size===5,"distinct size methods");
  return {a,list:queries(inside(a.methods))};
}

export function machineQuery(tokens:Row,get:()=>RecordIndex){
  if(!["target_info","num_bits","from_bits","Serialize","MachineSize"].every(x=>tokens.includes(x)))return;
  const {list,d,notes,emit}=visitorSource(tokens,parse);
  const {api,callback}=machineInputs(get(),d);
  return notes(0,"use")+`import {u128,Option,usize} from "${api}";
import {with_} from "${callback}";
`+emit`${notes(0,"struct","MachineInfo")}export interface MachineInfo{
    endian:Endian,
    pointer_width:MachineSize,
}
${notes(0,"impl","MachineInfo")}export class MachineInfo{
${list.map(x=>notes(4,"fn",x.method)+x.ts).join("")}}
${notes(0,"enum","Endian")}export enum Endian{
    Little="Little",
    Big="Big",
}
${notes(0,"struct","MachineSize")}export class MachineSize extends usize{
${notes(4,"fn","bytes")}    public @bytes():usize{
        let self=this;
        return self._num_bits/8n
    }
${notes(4,"fn","bits")}    public @bits():usize{
        let self=this;
        return self._num_bits
    }
${notes(4,"fn","from_bits")}    static from_bits(num_bits:usize):MachineSize{
        return new MachineSize(num_bits)
    }
${notes(4,"fn","max")}    public @max():Option<u128>{
        let self=this;
        return (self._num_bits<=128n)?u128.MAX>>u128.shift(128n-self.@bits()):null
    }
}
${notes(0)}`;
}

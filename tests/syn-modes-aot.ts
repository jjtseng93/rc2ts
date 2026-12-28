import {stable_hash_derive,stable_hash_no_context_derive} from "../output/rustc_macros/src/stable_hash";
import {Attribute,Attributes,Data,DeriveInput,Field,GenericParam,Generics,NestedMeta,Structure,Variant} from "../src/host-syn";

const project=new NestedMeta("project",undefined,[new NestedMeta("資料"),new NestedMeta("unused")]);
const fields=[
  new Field("item",["I"],new Attributes([new Attribute("other"),new Attribute("stable_hash",[project])]),"I::Item"),
  new Field("counter",[],new Attributes([new Attribute("stable_hash",[new NestedMeta("ignore")])]),"usize"),
  new Field("len",[],undefined,"u8")
];
const v=new Variant("Entry","Named",fields);
const g=new Generics([new GenericParam("Type","I")]);
const data=new DeriveInput("List",Data.Enum,[v,new Variant("End","Unit")],g);
console.log(stable_hash_derive(new Structure(data)));
console.log(stable_hash_no_context_derive(new Structure(data)));
console.log(stable_hash_derive(new Structure(new DeriveInput("Entry",Data.Struct,[v],g))));
const large:Variant[]=[];
for(let i=0;i<257;i++)large.push(new Variant("V"+i,"Unit"));
console.log(stable_hash_no_context_derive(new Structure(new DeriveInput("Many",Data.Enum,large))));

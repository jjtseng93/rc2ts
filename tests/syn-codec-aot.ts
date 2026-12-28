import {
  type_decodable_derive,blob_decodable_derive,lazy_decodable_derive,decodable_derive,decodable_nocontext_derive,
  type_encodable_derive,meta_encodable_derive,encodable_derive,encodable_nocontext_derive,
} from "../output/rustc_macros/src/serialize";
import {Data,DeriveInput,Field,GenericParam,Generics,Span,Structure,Variant} from "../src/host-syn";

function variants(input:DeriveInput){
  console.log(type_decodable_derive(new Structure(input)));
  console.log(blob_decodable_derive(new Structure(input)));
  console.log(lazy_decodable_derive(new Structure(input)));
  console.log(decodable_derive(new Structure(input)));
  console.log(decodable_nocontext_derive(new Structure(input)));
  console.log(type_encodable_derive(new Structure(input)));
  console.log(meta_encodable_derive(new Structure(input)));
  console.log(encodable_derive(new Structure(input)));
  console.log(encodable_nocontext_derive(new Structure(input)));
}
const fields=[new Field("識別",["T"],undefined,"& 'a T",new Span(18,23),new Span(10,16)),
  new Field("n",[],undefined,"usize",new Span(28,33),new Span(25,26))];
const generics=new Generics([new GenericParam("Lifetime","'a"),new GenericParam("Type","T")]);
const v=new Variant("Entry","Named",fields);
variants(new DeriveInput("Entry",Data.Struct,[v],generics));
variants(new DeriveInput("Items",Data.Enum,[v,new Variant("Next","Unnamed",[new Field("",[],undefined,"u64")]),
  new Variant("Empty","Unit")],generics));
variants(new DeriveInput("Void",Data.Enum,[]));
variants(new DeriveInput("One",Data.Enum,[new Variant("Nil","Unit")]));
const tags:Variant[]=[];
for(let i=0;i<255;i++)tags.push(new Variant("V"+i,"Unit"));
const many=new DeriveInput("Large",Data.Enum,tags);
console.log(encodable_derive(new Structure(many)));
console.log(decodable_derive(new Structure(many)));

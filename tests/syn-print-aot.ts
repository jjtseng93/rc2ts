import {print_attribute} from "../output/rustc_macros/src/print_attribute";
import {Data,DeriveInput,Field,GenericParam,Generics,Span,Spanned,Structure,Variant} from "../src/host-syn";

const v=new Variant("Record","Named",[new Field("類別",["T"],undefined,"Box<T>"),new Field("count",[],undefined,"usize")]);
const generics=new Generics([new GenericParam("Type","T")]);
const data=new DeriveInput("Attr",Data.Enum,[v,new Variant("Value","Unnamed",[new Field(""),new Field("")]),new Variant("End","Unit")],generics);
function run(item:DeriveInput){
  const result=print_attribute(new Structure(item));
  if(result.span)throw Error(result.toString());
  console.log(result.toString());
}
run(data);
run(new DeriveInput("Record",Data.Struct,[v],generics));
const err=print_attribute(new Structure(new DeriveInput("Bad",Data.Union,[],new Generics(),new Span(7,12))));
if(!(err instanceof Spanned)||err.span?.start!==7||err.span.end!==12)throw Error("missing union span");
console.log(err.toString());

import {type_visitable_derive} from "../output/rustc_macros/src/type_visitable";
import {type_foldable_derive} from "../output/rustc_macros/src/type_foldable";
import {lift_derive} from "../output/rustc_macros/src/lift";
import {visitable_derive} from "../output/rustc_macros/src/visitable";
import {Attribute,Attributes,Data,DeriveInput,Field,GenericParam,Generics,NestedMeta,Structure,Variant} from "../src/host-syn";

const skipped=new Attributes([
  new Attribute("type_visitable",[new NestedMeta("ignore")]),
  new Attribute("visitable",[new NestedMeta("ignore")]),
  new Attribute("type_foldable",[new NestedMeta("identity")])
]);
const extra=new Attributes([new Attribute("visitable",[new NestedMeta("extra","(2, 3)")])]);
const input=new DeriveInput("資料",Data.Enum,[
  new Variant("Leaf","Unit"),
  new Variant("Pair","Unnamed",[new Field("",["T"],skipped),new Field("",["U"],extra)]),
  new Variant("Record","Named",[new Field("索引",["U"]),new Field("other",["T"],skipped)])
],new Generics([new GenericParam("Lifetime","'tcx"),new GenericParam("Type","T"),
  new GenericParam("Type","U","U: Clone")],["T: Copy"]));
console.log(type_visitable_derive(new Structure(input)));
console.log(type_foldable_derive(new Structure(input)));
console.log(lift_derive(new Structure(input)));
console.log(visitable_derive(new Structure(input)));
const item=new DeriveInput("Tree",Data.Struct,[new Variant("Tree","Named",[new Field("child",["T"])])],
  new Generics([new GenericParam("Type","T")]));
console.log(type_visitable_derive(new Structure(item)));
console.log(type_foldable_derive(new Structure(item)));

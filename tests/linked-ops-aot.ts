import {ProjectedUserTypesNode as Node} from "../output/rustc_mir_build/src/builder/matches/user_ty";
import {FieldIdx,VariantIdx} from "../output/rustc_abi/src/layout.indices";
import {UserTypeAnnotationIndex} from "../output/rustc_middle/src/ty/typeck_results.indices";
import {Vec} from "../src/collection-ordered";

class Adt {
  reads=0;
  variant(id:VariantIdx){
    this.reads++;
    return {name:"型別🍌"+id};
  }
}
const adt=new Adt();
const field=FieldIdx.new(40),variant=VariantIdx.new(60),base=UserTypeAnnotationIndex.new(1);
const empty=Node.None.index().deref().leaf(field).variant(adt,variant,field);
console.log(empty.build_user_type_projections()===null,adt.reads);
const all=Vec.of(base);
all.push(UserTypeAnnotationIndex.new(5));
const first=Node.None.push_user_types(all).leaf(field);
const tail=first.deref().push_user_types(Vec.of(base)).variant(adt,variant,field)
  .subslice(9007199254740993n,2n).index();
const value=tail.build_user_type_projections();
if(!value)throw TypeError();
console.log(value.contents.length,adt.reads,first.build_user_type_projections()?.contents.length);
for(const projection of value.contents){
  const labels:string[]=[];
  for(const op of projection.projs){
    switch(op.tag){
      case "Deref": case "Index":labels.push(op.tag);break;
      case "Subslice":labels.push(op.tag+" "+op.from+" "+op.to+" "+op.from_end);break;
      case "Field":labels.push(op.tag+" "+op.data[0]);break;
      case "Downcast":labels.push(op.tag+" "+op.data[0]+" "+op.data[1]);break;
    }
  }
  console.log(projection.base,labels.join(","));
}
console.log(tail.build_user_type_projections()?.contents.length,adt.reads);

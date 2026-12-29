import {ValueVisitor} from "../output/rustc_const_eval/src/interpret/visitor";
import {
    NonZero,type FieldIdx,type Fields,type InterpCx,type Kind,type Layout,type MPlaceTy,type OpTy,type Ty,
} from "../output/rustc_const_eval/src/interpret/visitor.api";

type Machine={Provenance:number};
type Cx=InterpCx<void,Machine,Value>;
type Address=MPlaceTy<void,Machine,Value>;
type Operand=OpTy<void,Machine,Value>;
export class Field implements FieldIdx{
    constructor(readonly n:number){}
    as_usize(){return this.n;}
}
class Order{
    constructor(readonly items:Field[]){}
    iter(){return this;}
    copied(){return this.items;}
}
// Keep one storage layout for each discriminated union. The checked
// accessors expose only the active Rust payload.
class KindData<K extends Kind["tag"]>{
    constructor(readonly tag:K,private readonly body:object|null,private readonly adt:Def|null){}
    get data(){if(this.body===null)throw Error("not dyn");return this.body;}
    get def(){if(this.adt===null)throw Error("not ADT");return this.adt;}
}
class FieldData<K extends Fields["tag"]>{
    constructor(readonly tag:K,private readonly count:NonZero<number>|null,private readonly order:Order|null){}
    get fields(){if(!this.count)throw Error("not union");return this.count;}
    get in_memory_order(){if(!this.order)throw Error("not arbitrary");return this.order;}
}
export class Type{
    constructor(readonly data:Kind){}
    kind(){return this.data;}
}
class AddressOf{
    readonly layout;
    constructor(private readonly base:Value){this.layout=base.layout();}
    into(){return this.base;}
}
class Reference{
    constructor(readonly base:Value){}
    assert_mem_place(){return new AddressOf(this.base);}
}
export class Value{
    private readonly repr:Layout<void>;
    constructor(
        readonly label:string,
        kind:Kind=new KindData("Bool",null,null),
        fields:Fields=new FieldData("Primitive",null,null),
        variant:"Single"|"Empty"|"Multiple"="Single",
        readonly children:Value[]=[],
        readonly discriminant=0,
    ){
        this.repr={ty:new Type(kind),fields,variants:{tag:variant}};
    }
    layout(){return this.repr;}
    to_op(cx:Cx){
        if(!(cx instanceof Projections))throw Error("unexpected interpreter");
        return new Reference(this);
    }
    child(i:number){
        if(i<0||i>=this.children.length)throw Error("bad index");
        return this.children[i];
    }
}
class Elements{
    private index=0;
    constructor(private readonly owner:Projections,private readonly array:Value){}
    next(cx:Cx):{idx:bigint,field:Value}|null{
        if(cx!==this.owner)throw Error("changed interpreter");
        this.owner.polls++;
        if(this.index===this.array.children.length)return null;
        const i=this.index++;
        return {idx:BigInt(i),field:this.array.child(i)};
    }
}
export class Projections implements Cx{
    constructor(public polls=0){}
    read_discriminant(op:Operand){
        if(!(op instanceof Reference))throw Error("bad reference");
        return op.base.discriminant;
    }
    unpack_dyn_trait(place:Address,data:object){
        const parent=place.into(),kind=parent.layout().ty.kind();
        if(kind.tag!=="Dynamic"||kind.data!==data)throw Error("wrong vtable");
        return new AddressOf(parent.child(0));
    }
    project_to_ptr_in_box(v:Value):[Value,Value]{return [v.child(0),v.child(1)];}
    project_field(v:Value,index:FieldIdx){return v.child(index.as_usize());}
    project_array_fields(v:Value){return new Elements(this,v);}
    project_downcast(v:Value,index:number){return v.child(index);}
}
export class Walk extends ValueVisitor<void,Machine,Value>{
    readonly visited:string[]=[];
    constructor(readonly ecx:()=>Projections){super();}

    visit_union(v:Value,count:NonZero<number>){
        this.visited.push("U"+count.value);
        super.visit_union(v,count);
    }
    visit_box(ty:Ty<void>,ptr:Value){
        this.visited.push("B"+ptr.label);
        super.visit_box(ty,ptr);
    }
    visit_variantless(v:Value){
        this.visited.push("E"+v.label);
        super.visit_variantless(v);
    }
    visit_field(v:Value,n:number,field:Value){
        this.visited.push("F"+n+":"+field.label);
        super.visit_field(v,n,field);
    }
    visit_variant(v:Value,index:number,value:Value){
        this.visited.push("V"+index+":"+value.label);
        super.visit_variant(v,index,value);
    }
}
class Def{constructor(private readonly box:boolean){}is_box(){return this.box;}}
export function fixture(){
    const u=new Value("union",new KindData("Adt",null,new Def(false)),new FieldData("Union",new NonZero(3),null));
    const a=new Value("配列",new KindData("Slice",null,null),new FieldData("Array",null,null),"Single",[new Value("🚲"),u]);
    const box=new Value("box",new KindData("Adt",null,new Def(true)),new FieldData("Primitive",null,null),"Single",[new Value("ptr"),a]);
    const dyn=new Value("dyn",new KindData("Dynamic",{},null),new FieldData("Primitive",null,null),"Single",[box]);
    const empty=new Value("never",new KindData("Never",null,null),new FieldData("Primitive",null,null),"Empty");
    const fields:Fields=new FieldData("Arbitrary",null,new Order([new Field(1),new Field(0)]));
    const tuple=new Value("tuple",new KindData("Tuple",null,null),fields,"Single",[empty,dyn]);
    return new Value("enum",new KindData("Adt",null,new Def(false)),new FieldData("Primitive",null,null),"Multiple",[new Value("ignored"),tuple],1);
}
export function run(){
    const context=new Projections();
    const visitor=new Walk(()=>context);
    visitor.visit_value(fixture());
    return visitor.visited.join(",")+"/"+visitor.ecx().polls;
}
if(import.meta.main)console.log(run());

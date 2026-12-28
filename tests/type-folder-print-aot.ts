import {Display, Debug, Display_Region, into_diag_arg_impls as diag} from "../output/rustc_type_ir/src/ir_print";
import {fmt, TraitRef, FnSig, PatternKind} from "../output/rustc_type_ir/src/ir_print.types";

type Value={readonly value?:unknown};
type Formatter=fmt.Formatter<"_">;
class Standard {
    static print(t:Value,f:Formatter){return f.write_str("display:"+t.value)}
    static print_debug(t:Value,f:Formatter){return f.write_str("debug:"+t.value)}
};
class Ranges {
    static print(t:Value,f:Formatter){return f.write_str(".."+t.value)}
    static print_debug(t:Value,f:Formatter){return f.write_str("range:"+t.value)}
};
// One Interner can implement IrPrint<T> generically and provide a second
// dictionary for a type that does not meet that impl's bounds.
class Printer {
    constructor(readonly type:fmt.ty){}
    print(t:Value,f:Formatter){
        return this.type===PatternKind?Ranges.print(t,f):Standard.print(t,f);
    }
    print_debug(t:Value,f:Formatter){
        return this.type===PatternKind?Ranges.print_debug(t,f):Standard.print_debug(t,f);
    }
}
const p=new Printer(TraitRef);
class Item {
    constructor(readonly value:string){}
    to_string(){
        const out=new fmt.Text();
        if(!new Display(p).fmt(this,out).ok)throw Error("fmt failed");
        return out;
    }
    debug(f:fmt.Formatter<"_">){return new Debug(p).fmt(this,f);}
}
const t=new Item("印🦀");
const r={full_string(){return new diag.implTraitRef().full_string(t)}};
console.log(r.full_string().data,new diag.implAliasConst().full_string(t).data,
    new diag.implBinder().full_string({skip_binder:()=>r}).data);
console.log(new diag.implExistentialTraitRef().full_string(t).data,new diag.implFnSig().full_string(t).data,
    new diag.implClosureKind().full_string({as_str:()=>"FnOnce"}).data);
const out=new fmt.Text();
const region={value:t.value,to_string:()=>t.to_string()};
const regionPrinter={
    print(value:typeof region,f:fmt.Formatter<"_">){return f.write_str(value.to_string().value)},
    print_debug(value:typeof region,f:fmt.Formatter<"_">){return f.write_str("debug:"+value.to_string().value)},
};
new Display_Region(regionPrinter).fmt(region,out);
console.log(out.value,new diag.implRegion().full_string(region).data);
try{new Debug(new Printer(FnSig)).fmt(t,out)}catch{console.log("missing Debug")}

const range=new Printer(PatternKind),buf=new fmt.Text();
new Display(range).fmt(t,buf);
new Debug(range).fmt(t,buf);
console.log(buf.value);

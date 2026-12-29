import {CfgEntry as C} from "../output/rustc_ast/src/attr/data_structures"
import {ThinVec} from "../output/rustc_ast/src/attr/data_structures.api"
import {RustcVersion} from "../output/rustc_ast/src/attr/version"
import {type fmt} from "../src/compat"
type Span={lo:number;hi:number}
function expr(x:number,reverse:boolean){
 const s={lo:x,hi:x+2}
 const yes=C.Bool(true,s),no=C.Bool(false,s)
 const named=C.NameValue({name:"a",value:"漢🙂\n",span:s})
 const t=C.NameValue({name:"bc",value:null,span:s})
 const any=C.Any(ThinVec.collect([C.Not(no,s),named,t]),s)
 const version=C.Version(new RustcVersion(1,70,3),s)
 return C.All(ThinVec.collect(reverse?[version,any,yes]:[yes,any,version]),s)
}
const a=expr(1,true),b=expr(3,false);
console.log(a.is_equivalent_to(b),a.span().lo)
let visits=0;
function shift(s:Span){visits++;return {lo:s.lo+3,hi:s.hi+3}}
a.lower_spans(shift);
console.log(a.span().lo,visits);
class Sink {
 text=""
 constructor(private limit:number){}
 write_str(x:string):fmt.Result{
  if(--this.limit<0)return {ok:false,error:Error("full")}
  this.text+=x
  return {ok:true,value:undefined}
 }
}
const ok=new Sink(100),bad=new Sink(2)
console.log(a.fmt(ok).ok,ok.text,a.fmt(bad).ok,bad.text)
const s={lo:2,hi:8};
const one=C.NameValue({name:"a",value:null,span:s}),two=C.Version(null,s);
const diff=C.NameValue({name:"a",value:"",span:s});
const left=C.All(ThinVec.collect([one,one]),s),right=C.All(ThinVec.collect([one,diff]),s);
console.log(one.is_equivalent_to(diff),two.is_equivalent_to(C.Version(null,s)),left.is_equivalent_to(right),right.is_equivalent_to(left));
const empty=new Sink(10);
console.log(two.fmt(empty).ok,empty.text.length,one.span().lo,diff.span().hi)
for(let n=0;n<12;n++){
  const fail=new Sink(n);
  if(a.fmt(fail).ok)throw Error("format error was ignored");
}
// Every list and Box in a derived clone must be independent. Keep the
// Symbol value and copy the Version fields along with the spans.
const original=expr(1,true),copy=original.clone();
copy.lower_spans(shift);
const before=original.data,after=copy.data;
if(before.tag!=="All"||after.tag!=="All"||before.All===after.All)throw Error("outer list");
const [v0,a0]=before.All.as_slice(),[v1,a1]=after.All.as_slice();
if(v0.data.tag!=="Version"||v1.data.tag!=="Version"||v0.data.Version===v1.data.Version)throw Error("version alias");
if(a0.data.tag!=="Any"||a1.data.tag!=="Any"||a0.data.Any===a1.data.Any)throw Error("inner list");
const [n0]=a0.data.Any.as_slice(),[n1]=a1.data.Any.as_slice();
if(n0.data.tag!=="Not"||n1.data.tag!=="Not"||n0.data.Not===n1.data.Not)throw Error("shared box");
console.log(original.is_equivalent_to(copy),n0.data.Not.span().lo,n1.data.Not.span().lo);

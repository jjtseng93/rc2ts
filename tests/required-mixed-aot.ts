import {Input,compute} from "./required-aot";
import {postorder,reachable} from "../output/rustc_middle/src/mir/traversal";
const input=new Input();
let order="";
const it=reachable<1>(input);
for(let p=it.next();p;p=it.next())order+=p[0];
for(const [bb] of postorder<1>(input))order+=bb;
if(order!=="021120")throw Error("order "+order);
console.log(compute(true),compute(false));

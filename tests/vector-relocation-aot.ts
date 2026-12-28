import {View} from "../src/collection-pointer";
import {impl,implVec,implSmallVec,implThinVec} from "../output/rustc_data_structures/src/flat_map_in_place";
import {Vec,ptr} from "../output/rustc_data_structures/src/flat_map_in_place.api";
import {ThinVec} from "../src/collections";

const input=["a","b","c","d","e"];
const rows=ThinVec.collect(input);
const table=new Vec(rows.as_mut_slice());
const view=new View(table,implThinVec<string>),work=impl<View<Vec<string>,string>,string>();
let log="";
function convert(value:string){
  log+=value;
  if(value==="!")throw Error("停止");
  return new Vec<string>(value==="a"?["甲","🦀","乙"]:value==="b"||value==="c"?[]:[value+"x"]);
}
work.flat_map_in_place(view,convert);
console.log(log,rows.as_slice().join(","));
const normal=implVec<string>(),thin=implThinVec<string>(),small=implSmallVec<string,2>();
normal.insert(table,0,"a");
thin.insert(table,0,"b");
small.insert(table,0,"c");
console.log(normal.len(table),thin.len(table),small.len(table));
ptr.write(normal.as_mut_ptr(table),"🦀");
ptr.write(thin.as_mut_ptr(table).add(1),"2");
ptr.write(small.as_mut_ptr(table).add(2),"3");
console.log(ptr.read(normal.as_ptr(table)),ptr.read(thin.as_ptr(table).add(1)),ptr.read(small.as_ptr(table).add(2)));
small.set_len(table,5);thin.set_len(table,4);normal.set_len(table,3);
thin.insert(table,2,"!");
try{work.flat_map_in_place(view,convert)}catch{console.log(log,table.len())}

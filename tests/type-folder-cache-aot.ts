import {DelayedMap,DelayedSet} from "../output/rustc_type_ir/src/data_structures/delayed_map";
const m=DelayedMap.default<number,number>(2),s=DelayedSet.default<number>(2);
console.log(m.insert(1,1),m.insert(1,2),m.len(),m.capacity(),m.get(1));
console.log(s.insert(1),s.insert(1),s.contains(1));
for(let i=0;i<3;i++){m.insert(i,i);s.insert(i);}
console.log(m.capacity(),m.len(),m.get(1)?.value,s.contains(1));
console.log(m.insert(1,9),m.capacity(),m.len(),m.get(1)?.value,s.insert(1));
m.clear();s.clear();
console.log(m.len(),m.capacity(),m.get(1),s.contains(1));
console.log(m.insert(1,4),m.len(),s.insert(1),s.contains(1));

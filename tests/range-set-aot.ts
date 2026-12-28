import {IntervalSet,SparseIntervalMatrix} from "../output/rustc_index/src/interval";
import {Bound,RangeBounds,range,inclusive} from "../output/rustc_index/src/interval.api";
import {insert_collapses,contains,insert,insert_range,insert_range_dual,last_set_before_adjacent,last_set_in} from "../output/rustc_index/src/interval/tests";

insert_collapses();
contains();
insert();
insert_range();
insert_range_dual();
last_set_before_adjacent();
last_set_in();

const set=IntervalSet.new(30);
set.insert_range(range(2,7));
set.insert_range(range(9,15));
set.insert_range(inclusive(18,19));
const changed=set.insert_range(new RangeBounds(6,18,Bound.Excluded,Bound.Excluded));
console.log(changed,set.insert(6),set.contains(1),set.contains(19));
console.log(set.last_set_in(range(0,11)),set.last_set_in(range(19)),set.iter().collect().length);

const other=set.clone();
other.append(21);
other.append_range(inclusive(22,23));
console.log(other.superset(set),set.superset(other),set.disjoint(other),set.first_unset_in(range(4)),other.intersects_range(range(22,24)));
const m=SparseIntervalMatrix.new(30);
m.append(3,4);
m.append_range(1,inclusive(1,3));
m.insert(3,2);
m.insert_range(0,range(2,5));
console.log(m.disjoint_rows(1,3),m.union_row(4,other),m.contains(4,5),m.union_rows(0,1),m.rows().length);
m.insert_all_into_row(4);
const saved=m.clone();
m.clear_row(1);
let count=0;
for(const [,r] of m.iter_enumerated())count+=r.iter().collect().length;
console.log(count);
console.log(saved.row(1)?.iter().collect().length);

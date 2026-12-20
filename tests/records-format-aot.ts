import {format_with_underscores,usize_with_underscores,isize_with_underscores,f64p1_with_underscores} from "../output/rustc_data_structures/src/thousands/mod";
import {test_format_with_underscores,test_usize_with_underscores,test_isize_with_underscores,test_f64p1_with_underscores} from "../output/rustc_data_structures/src/thousands/tests";
import {format,insert,is_digit,str} from "../src/compat";

// Run the actual translated assertions even when imported as a dependency.
test_format_with_underscores();
test_usize_with_underscores();
test_isize_with_underscores();
test_f64p1_with_underscores();
console.log(usize_with_underscores(1_000_000),isize_with_underscores(-1234),format_with_underscores("-9876543🧑🏽‍🔧"));
for(const x of [1.25,1.75,-1.25,-0,0.125,1.375,1e21,NaN,Infinity,-Infinity,-1e-300])
  console.log(f64p1_with_underscores(x),format("{x:.2}",x));
console.log(str("漢🦀x").find(is_digit(36)),insert("📳a",4,"🍏"));

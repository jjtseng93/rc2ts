import {AllVariants} from "../output/rustc_session/src/macros";
enum Colour { Amber, Green=7 }
const values:AllVariants<Colour>={ALL_VARIANTS:[Colour.Amber,Colour.Green]};
console.log(values.ALL_VARIANTS.join(","));
console.log(AllVariants.expand("色",["綠","紅"]));
console.log(AllVariants.expand("Empty",[]));

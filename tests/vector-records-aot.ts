import {Uncovered} from "../output/rustc_pattern_analysis/src/diagnostics";
import type {WitnessPat} from "../output/rustc_pattern_analysis/src/@diagnostics";
import type {Span} from "../output/rustc_span/src/span_encoding.types";
type Witness=WitnessPat<1,1>;
const span={} as Span;
class Pattern {
  readonly text:string;
  constructor(text:string){this.text=text;}
  static print(w:Witness){if(!(w instanceof Pattern))throw TypeError();return w.text;}
}
const cx={
    count:0,
    print_witness_pat(w:Witness){this.count++;return Pattern.print(w);}
};
const entries=[new Pattern("🌿"),new Pattern("漢字"),new Pattern("é"),new Pattern("余")] as unknown as Witness[];
console.log(JSON.stringify(Uncovered.new(span,cx,entries.slice(0,1))));
console.log(JSON.stringify(Uncovered.new(span,cx,entries.slice(0,2))));
console.log(JSON.stringify(Uncovered.new(span,cx,entries)));
try{Uncovered.new(span,cx,[]);}catch{console.log("none",cx.count);}

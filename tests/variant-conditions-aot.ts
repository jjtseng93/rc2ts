import {TypeError,ExpectedFound,involves_regions,must_include_note,
  FromTypeErrorForNoSolution,FromTypeErrorForNoSolutionOrRerunNonErased} from "../output/rustc_type_ir/src/error";
import type {Region,Const,ty} from "../output/rustc_type_ir/src/error.variants";
import {NoSolution} from "../output/rustc_type_ir/src/solve/mod.NoSolution";

type I={Safety:boolean;Ty:string;TraitId:number;DefId:number;BoundExistentialPredicates:string};
const choices=new TypeError<I>();
// Opaque input handles. Classification must depend only on the variant,
// never the external representation or equality of the supplied objects.
const region={} as Region<I>,other={} as Region<I>,bound={} as ty.BoundRegion<I>;
const constant={} as Const<I>,alias={} as ty.AliasTermKind<I>;
const abi={} as Parameters<typeof choices.AbiMismatch>[0]["found"];
const polarity=0 as ty.ClausePolarity;
const found=ExpectedFound.new("🙂","字");
const rows=[
  choices.Misc(),choices.PolarityMismatch(ExpectedFound.new(polarity,polarity)),
  choices.SafetyMismatch(ExpectedFound.new(false,true)),choices.AbiMismatch(ExpectedFound.new(abi,abi)),
  choices.Mutability(),choices.ArgumentMutability(2n),choices.TupleSize(ExpectedFound.new(1n,2n)),
  choices.ArraySize(ExpectedFound.new(constant,constant)),choices.ArgCount(),
  choices.RegionsDoesNotOutlive(region,other),choices.RegionsInsufficientlyPolymorphic(bound,region),
  choices.RegionsPlaceholderMismatch(),choices.Sorts(found),choices.ArgumentSorts(found,3n),
  choices.Traits(ExpectedFound.new(2,3)),choices.VariadicMismatch(ExpectedFound.new(false,true)),
  choices.SplatMismatch(ExpectedFound.new<bigint|null>(null,255n)),choices.CyclicTy("測試🙂"),choices.CyclicConst(constant),
  choices.ProjectionMismatch(ExpectedFound.new(alias,alias)),choices.ExistentialMismatch(found),
  choices.ConstMismatch(ExpectedFound.new(constant,constant)),choices.IntrinsicCast(),choices.ForceInlineCast(),
  choices.TargetFeatureCast(12),
];
export function verify(){
  const notes="0000111011110010000111110";
  if(rows.length!==notes.length)throw Error("variant count");
  for(let i=0;i<rows.length;i++){
    const value=rows[i];
    if(involves_regions(value)!==(i>=9&&i<=11)||must_include_note(value)!==(notes[i]==="1"))throw Error(value.tag);
    if(FromTypeErrorForNoSolution.from(value)!==NoSolution)throw Error("wrong unit");
    const wrapped=FromTypeErrorForNoSolutionOrRerunNonErased.from(value);
    if(wrapped.tag!=="NoSolution"||wrapped.data!==NoSolution)throw Error("wrong wrapper");
  }
  const pair=rows[13];
  if(pair.tag!=="ArgumentSorts"||pair.data.expected!=="🙂"||pair.data.found!=="字"||pair.other!==3n)throw Error("payload");
  const item=rows[9];
  if(item.tag!=="RegionsDoesNotOutlive"||item.data!==region||item.other!==other)throw Error("regions");
}
if(import.meta.main)verify();

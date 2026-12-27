import {SmallCStr} from "../output/rustc_data_structures/src/small_c_str";
import {Str,IntoIterator} from "../src/std-c";

for(const text of ["","abc","🦀".repeat(9)]){
  const plain=SmallCStr.new(new Str(text));
  const terminated=SmallCStr.new_with_nul(new Str(text+"\0"));
  const iterated=SmallCStr.from_iter(new IntoIterator([new Str(text)]));
  const copied=SmallCStr.from(iterated.as_c_str());
  console.log(plain.len_with_nul(),terminated.spilled(),iterated.spilled(),copied.spilled(),
    plain.deref().equals(terminated.deref()),copied.as_c_str().equals(terminated.as_c_str()));
}

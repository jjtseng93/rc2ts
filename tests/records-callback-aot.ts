import {error_codes} from "../output/rustc_error_codes/src/lib";
const ids=error_codes((literals,trailing)=>{
  if(!trailing)throw Error("missing comma");
  const names:string[]=[];
  for(const n of literals)names.push("E"+n);
  return names;
});
console.log(ids.join(" "));

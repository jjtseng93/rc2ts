// Exercise the compiler as an embedded client with its own source loader.
// The CLI uses the package manifest. This probe supplies an explicit crate.
import {compileRust} from "../src/rustc";
import {RealFileLoader} from "../output/rustc_span/src/source_map.partial";

const [,,entry,spec]=process.argv;
const param=String(spec),at=param.indexOf("="),crate=param.slice(0,at),file=param.slice(at+1);
if(!entry||at<=0||!file)throw Error("expected binary.rs crate=library.rs");
const source=String(await new RealFileLoader().read_file(file));
const library={name:crate,file,manifest:"",source};
console.log(await compileRust(String(entry),(_file,name)=>name===crate?library:undefined));

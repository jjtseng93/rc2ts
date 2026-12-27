import {SourceFile} from "../output/rustc_span/src/lib.partial";
import {analyze_source_file,analyze_source_file_generic} from "../output/rustc_span/src/analyze_source_file";
import {test} from "../output/rustc_span/src/analyze_source_file/tests";
import {as_bytes} from "../src/source";

const value="甲\n\n🙂e\u0301\n";
test({case:"四位元組",text:value,lines:[0,4,5],multi_byte_chars:[[0,3],[5,4],[10,2]]});
const file=SourceFile.new("🦀.rs","\uFEFF甲\r\n\n🙂e\u0301\n");
console.log(JSON.stringify([file.lines.Lines,file.multibyte_chars]));
const {_0:starts,_1:multibyte}=analyze_source_file(value);
console.log(JSON.stringify([starts,multibyte]));
const lines:number[]=[],chars:{pos:number;bytes:number}[]=[];
const overflow=analyze_source_file_generic(as_bytes("a\n🦀z"),3,13,lines,chars);
console.log(JSON.stringify([overflow,lines,chars]));

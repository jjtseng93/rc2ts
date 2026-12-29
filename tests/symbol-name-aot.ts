import {LintName,Display,IntoDiagArg} from "../output/rustc_lint_defs/src/lint_name";
import {Writer as Messages} from "../output/rustc_lint_defs/src/lint_name.api";

class Segments{
    constructor(private readonly items:string[]){}
    collect(){return this.items}
}
function main(){
    const sink=new Messages();
    for(const parts of [["HELLO"],["CrAtE","測試🦀"],["CΛIPPY","MIXED","ΣΟΣ","İ"]]){
        let name=LintName.new(new Segments(parts));
        const from=LintName.from_str(parts.join("::"));
        if(name.tool!==from.tool||name.name!==from.name)throw Error("name");
        const lower=LintName.to_lowercase(name);
        const ok=Display.fmt(lower,sink);
        if(!ok.ok)throw ok.error;
        console.log(LintName.is(lower,"hello"),IntoDiagArg.full_string(lower).tag);
    }
    console.log(sink.value);
}
if(import.meta.main)main();

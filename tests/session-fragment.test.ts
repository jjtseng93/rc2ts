import {test,expect} from "bun:test";
import {resolve} from "node:path";
import {configFragment,outputFragment} from "../src/session-fragment";
import {build_session_options} from "../output/rustc_session/src/config.partial";
import {EarlyDiagCtxt, Matches} from "../src/session";

test("session fragments reproduce checked-in files and follow changed upstream values",async()=>{
  for(const f of [await outputFragment(),await configFragment()]){
    expect(f.ts).toBe(await Bun.file(f.target).text());
  }
  const source=(name:string)=>Bun.file(resolve(import.meta.dir,"../compiler/rustc_session/src/"+name+".rs")).text();
  const config=await source("config");
  expect((await configFragment(config.replace("output_types.insert(OutputType::Exe, None)","output_types.insert(OutputType::Mir, None)"))).ts)
    .toContain("output_types.insert(s.OutputType.Mir.shorthand");
  await expect(configFragment(config.replace("split_out_file_name(output_type)","unsupported(output_type)"))).rejects.toThrow();
  expect((await outputFragment((await source("output")).replace('shorthand: "llvm-ir"','shorthand: "ir"'))).ts)
    .toContain('shorthand: "ir"');
});

test("session selects default link, multiple destinations, edition and fatal diagnostics",()=>{
  const parse=(...args:string[])=>build_session_options(new EarlyDiagCtxt(),new Matches(args,"2024","hello"),true);
  expect([...parse().output_types.paths]).toEqual([["link",undefined]]);
  const session=parse("llvm-ir=out,mir=-","obj,llvm-ir=a=b");
  expect(session.edition).toBe("2024");
  expect(session.crate_name).toBe("hello");
  expect([...session.output_types.paths]).toEqual([["llvm-ir","a=b"],["mir","-"],["obj",undefined]]);
  expect(()=>parse("wrong")).toThrow("unknown emission type");
  expect(()=>parse("thin-link-bitcode")).toThrow("-Zunstable-options");
  expect(()=>parse("obj=")).toThrow("missing output path");
});

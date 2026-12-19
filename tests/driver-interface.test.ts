import {test,expect} from "bun:test";
import {interfaceFragment} from "../src/driver-fragment";
import {Invocation, EarlyDiagCtxt, type Config} from "../src/driver-interface";
import {build_session_options} from "../output/rustc_session/src/config.partial";
import {run_compiler} from "../output/rustc_interface/src/interface.partial";

function setup(){
  const input=new Invocation([],"hello.rs");
  const opts=build_session_options(new EarlyDiagCtxt(),input,true);
  const config:Config={input,opts,psess_created(){input.events.push("psess");},track_state(){input.events.push("track");}};
  return config;
}

test("run_compiler is regenerated and calls hooks before entering the session",async()=>{
  const f=await interfaceFragment();
  expect(f.ts).toBe(await Bun.file(f.target).text());
  const config=setup();
  await run_compiler(config,async compiler=>{
    expect(compiler.sess.config.opts).toBe(config.opts);
    config.input.events.push("entered");
  });
  expect(config.input.events).toEqual(["run_compiler","psess","track","entered","finish_diagnostics"]);
});

test("run_compiler finishes diagnostics on unwind and propagates delayed errors",async()=>{
  for(const kind of ["unwind","error","delayed"]){
    const config=setup();
    await expect(run_compiler(config,async compiler=>{
      if(kind==="unwind")throw Error(kind);
      if(kind==="error")compiler.sess.dcx().error(kind);
      else compiler.sess.dcx().delay(kind);
    })).rejects.toThrow(kind);
    expect(config.input.events.at(-1)).toBe("finish_diagnostics");
  }
});

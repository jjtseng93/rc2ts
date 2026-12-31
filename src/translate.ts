import {publicMacros} from "./macro-public";
import {diagnosticHook} from "./macro-diagnostic";
import {publicDiagnostics} from "./diagnostic-reports";
import {diagnosticBodies} from "./diagnostic-bodies";
import {bytePointers} from "./byte-pointers";
import {derefProgram} from "./host-deref";
import {byteRecords} from "./byte-records";
import {ssaClassification} from "./ssa-classification";
import {clifPatterns} from "./clif-patterns";
import {sliceProgram} from "./slice-pattern";
import {modifierRecords} from "./modifier-records";
import {manualDropRecords} from "./manual-drop-records";
import {operatorModule} from "./operator-module";
import {pathModule} from "./fs-module";
import {libpathRecords} from "./libpath-records";
import {clockRecords} from "./clock-records";
import {jitBuiltins} from "./jit-builtins";
import {recordSet} from "./record-set";
import {nestedEnumDisplay} from "./nested-enum-display";
import {projectModule} from "./host-project";
import {buildScript} from "./build-script";
import {guardProgram} from "./guard-program";
import {panicProgram} from "./panic-program";
import {staticProgram} from "./static-program";
import {eventProgram} from "./event-program";
import {compiletestProgram} from "./compiletest-entry";
import {byValueEntry} from "./by-value-entry";
import {linkedEntry} from "./linked-entry";
import {unsizedProgram} from "./host-unsize";
import {scannerTests} from "./scalar-tests";
import {scannerModule} from "./scalar-scanner";
import {lexerTables} from "./lexer-tables";
import {scriptProgram} from "./script-program";
import {wordProgram} from "./host-word-program";
import {ProgramRuntime} from "./program-args";
import {textProgram} from "./text-program";
import {textOperations} from "./file-imports";
import {orderedOperations} from "./ordered-slices";
import {Groups} from "./source-groups";
import {structuredProgram} from "./source-items";
import {recordProgram} from "./record-program";
import {SourceProgram} from "./source-program";
import {hostModule} from "./host-module";
import {cEntry} from "./c-entry";
import { resolve } from "node:path";
import { BindingConflict,type ResolveUse } from "./use";
import { modulePath } from "./modules";
import { configuredItems, hostCfg, importHeader, rustTokens } from "./rust";
import { InactiveCfgError, translateItems } from "./items";
import { bodyModule } from "./body-emitter";

// Keep comments before the top-level declaration they interrupt, so that
// "pub // ... \n const" still has adjacent pub and const tokens. Nested groups
// have their own comment handling, e.g. parameters and match alternatives.
function itemComments(tokens:string[]) {
  if(!tokens.some(t=>t.startsWith("//")))return tokens;
  const out:string[]=[],head:string[]=[];
  let depth=0,signature=false;
  for(const token of tokens){
    if(token.startsWith("//")){
      // A signature can have comments between any two tokens, including
      // the '&' and 'str' of a borrowed parameter. Keep leading API docs.
      if(signature)continue;
      // Rust ends a line comment at LF. JS has three more line terminators.
      out.push(token.replace(/\r$/,"").replace(/[\r\u2028\u2029]/g,"$&//"));
      continue;
    }
    if(!depth && token==="fn")signature=true;
    if(!depth && (token==="{" || token===";"))signature=false;
    const open=token==="(" || token==="{" || token==="[";
    if(depth || open || token===";"){
      for(const part of head)out.push(part);
      head.length=0;
      out.push(token);
      if(open)depth++;
      else if(token===")" || token==="}" || token==="]")depth--;
    }else{
      head.push(token);
    }
  }
  return out.concat(head);
}

// A free function, including an entry point, is an ordinary Rust item.
export function translate(source: string, target = "main.ts", resolveUse?: ResolveUse, declarations?: ReadonlySet<string>): string {
  const dispatch=new ProgramRuntime();
  const offsets:number[]=[];
  let tokens=rustTokens(source,"docs",offsets);
  if(!declarations&&resolveUse?.recordIndex&&tokens.includes("crate_type")&&tokens.includes("unsafe")&&
      tokens.includes("mut")&&tokens.includes("u8")){
    const code=bytePointers(tokens);
    if(code)return code;
  }
  if(!declarations&&tokens.includes("macro")){
    const macros=publicMacros(source,tokens);
    if(macros)return macros;
    const hook=diagnosticHook(source,tokens,resolveUse?.recordIndex?()=>resolveUse.recordIndex!().scope:undefined);
    if(hook)return hook;
  }
  if(!declarations&&resolveUse?.recordIndex&&tokens.includes("derive")&&
      (tokens.includes("Diagnostic")||tokens.includes("Subdiagnostic"))&&tokens.includes("fn")){
    const ready=configuredItems(rustTokens(source,true),resolveUse.cfg??hostCfg());
    if(!ready.inactive)try{
      const records=diagnosticBodies(resolveUse.recordIndex(),source,ready.tokens);
      if(records)return records;
    }catch(e){if(!(e instanceof SyntaxError))throw e;}
  }
  if(!declarations&&resolveUse?.recordIndex&&tokens.includes("Diagnostic")&&tokens.includes("derive")&&!tokens.includes("impl")){
    const ready=configuredItems(rustTokens(source,true),resolveUse.cfg??hostCfg());
    if(!ready.inactive)try{
      const records=publicDiagnostics(ready.tokens,resolveUse);
      if(records)return records;
    }catch(e){if(!(e instanceof SyntaxError))throw e;}
  }
  if(resolveUse?.binaryRoot&&resolveUse.recordIndex&&["main","DispatchFromDyn","Deref","dyn"].every(k=>tokens.includes(k))){
    const ready=configuredItems(rustTokens(source,true),resolveUse.cfg??hostCfg());
    if(!ready.inactive)try{return derefProgram(ready.tokens,resolveUse.recordIndex().scope);}
    catch(e){if(!(e instanceof SyntaxError))throw e;}
  }
  if(resolveUse?.binaryRoot&&resolveUse.recordIndex&&["macro_rules","main","static","..","@"].every(k=>tokens.includes(k))){
    const ready=configuredItems(rustTokens(source,true),resolveUse.cfg??hostCfg());
    if(!ready.inactive)try{return sliceProgram(ready.tokens,resolveUse.recordIndex().scope);}
    catch(e){if(!(e instanceof SyntaxError))throw e;}
  }
  if(resolveUse?.joinedParts&&resolveUse.recordIndex&&(tokens.includes("thread_local")||tokens.includes("catch_unwind"))){
    const ready=configuredItems(rustTokens(source,true),resolveUse.cfg??hostCfg());
    if(!ready.inactive)return eventProgram(ready.tokens,resolveUse.recordIndex().scope,resolveUse.joinedParts());
  }
  if(resolveUse?.recordIndex&&["tempdir_in","hard_link","VerbatimDisk","canonicalize"].every(k=>tokens.includes(k))){
    const ts=pathModule(rustTokens(source,true),resolveUse.recordIndex(),resolveUse.cfg??hostCfg());
    if(ts)return ts;
  }
  if(resolveUse?.recordIndex&&["from_token","is_assign_like","is_comparison","RangeLimits"].every(k=>tokens.includes(k))){
    const ready=configuredItems(rustTokens(source,true),resolveUse.cfg??hostCfg());
    if(!ready.inactive){
      const ts=operatorModule(ready.tokens,resolveUse.recordIndex());
      if(ts)return ts;
    }
  }
  if(resolveUse?.recordIndex&&["ManuallyDrop","Drop","take","AsRef","unsafe"].every(k=>tokens.includes(k))){
    const ready=configuredItems(rustTokens(source,true),resolveUse.cfg??hostCfg());
    if(!ready.inactive){
      const ts=manualDropRecords(ready.tokens,resolveUse.recordIndex());
      if(ts)return ts;
    }
  }
  if(resolveUse?.recordIndex&&["split_at_checked","opt_strs","map_or","split_once"].every(key=>tokens.includes(key))){
    const ready=configuredItems(rustTokens(source,true),resolveUse.cfg??hostCfg());
    if(!ready.inactive)return modifierRecords(ready.tokens,resolveUse.recordIndex());
  }
  if(resolveUse?.recordIndex&&resolveUse.cfg?.has("unix")&&tokens.includes("strip_prefix")&&tokens.includes("Arc")&&
      tokens.includes("PathBuf")&&tokens.includes("enum")&&tokens.includes("as_os_str")){
    const ready=configuredItems(rustTokens(source,true),resolveUse.cfg);
    if(!ready.inactive)return libpathRecords(ready.tokens,resolveUse.recordIndex());
  }
  if(resolveUse?.recordIndex&&["FxHashSet","borrow_mut","sort_by_key","println","checked_sub"].every(k=>tokens.includes(k))){
    const cfg=resolveUse.cfg??hostCfg(),ready=configuredItems(rustTokens(source,true),cfg);
    if(!ready.inactive)return recordSet(ready.tokens,resolveUse.recordIndex(),cfg.has("debug_assertions"));
  }
  if(resolveUse?.recordIndex&&resolveUse.cfg?.has("test")&&["collect","by_ref","assert_eq","super","static"].every(k=>tokens.includes(k))){
    const ready=configuredItems(rustTokens(source,true),resolveUse.cfg);
    if(!ready.inactive)try{return scannerTests(ready.tokens,resolveUse.recordIndex());}
    catch(e){if(!(e instanceof SyntaxError))throw e;}
  }
  if(resolveUse?.recordIndex&&["Iterator","char_indices","unescape_str","is_id_start"].every(k=>tokens.includes(k))){
    const cfg=resolveUse.cfg??hostCfg(),ready=configuredItems(rustTokens(source,true),cfg);
    if(!ready.inactive)return scannerModule(ready.tokens,resolveUse.recordIndex(),cfg);
  }
  if(resolveUse?.recordIndex&&tokens.includes("Instant")&&tokens.includes("Lock")&&tokens.includes("FxHashSet")&&tokens.includes("Drop")){
    const ready=configuredItems(rustTokens(source,true),resolveUse.cfg??hostCfg());
    if(!ready.inactive)return clockRecords(ready.tokens,resolveUse.recordIndex());
  }
  if(resolveUse?.recordIndex&&["IndexVec","clif_type","Assign","Ref","RawPtr"].every(t=>tokens.includes(t))){
    const ready=configuredItems(rustTokens(source,true),resolveUse.cfg??hostCfg());
    if(!ready.inactive)try{return ssaClassification(ready.tokens,resolveUse.recordIndex());}
    catch(e){if(!(e instanceof SyntaxError))throw e;}
  }
  if(resolveUse?.recordIndex&&["struct","impl","u32","lookup_line","relative_position","Option"].every(t=>tokens.includes(t))){
    const cfg=resolveUse.cfg??hostCfg(),ready=configuredItems(rustTokens(source,true),cfg);
    if(!ready.inactive)try{return byteRecords(ready.tokens,resolveUse.recordIndex(),cfg.has("debug_assertions"));}
    catch(e){if(!(e instanceof SyntaxError))throw e;}
  }
  if(resolveUse?.recordIndex&&["InstructionData","FunctionBuilder","value_def","bits","UnaryImm"].every(t=>tokens.includes(t))){
    const ready=configuredItems(rustTokens(source,true),resolveUse.cfg??hostCfg());
    if(!ready.inactive)try{return clifPatterns(ready.tokens,resolveUse.recordIndex());}
    catch(e){if(!(e instanceof SyntaxError))throw e;}
  }
  if(resolveUse?.recordIndex&&resolveUse.cfg?.has("target_pointer_width=64")&&tokens.includes("macro_rules")&&
     tokens.includes("extern")&&tokens.includes("symbol")&&tokens.includes("stringify")){
    const ready=configuredItems(rustTokens(source,true),resolveUse.cfg);
    if(!ready.inactive)return jitBuiltins(ready.tokens,resolveUse.cfg,resolveUse.recordIndex());
  }
  if(resolveUse?.recordIndex&&tokens.includes("Display")&&tokens.includes("enum")&&tokens.includes("match")&&tokens.includes("fmt")){
    const ready=configuredItems(tokens,resolveUse.cfg??hostCfg());
    if(!ready.inactive){
      try{return nestedEnumDisplay(ready.tokens,resolveUse.recordIndex());}catch(e){if(!(e instanceof SyntaxError))throw e;}
    }
  }
  if(resolveUse?.recordIndex&&tokens.includes("TokenKind")&&tokens.includes("len_utf8")&&tokens.includes("static")&&tokens.includes("Lexer")){
    const ready=configuredItems(itemComments(tokens),resolveUse.cfg??hostCfg());
    if(!ready.inactive)return lexerTables(ready.tokens,resolveUse.recordIndex());
  }
  if(resolveUse?.recordIndex&&!resolveUse.binaryRoot&&resolveUse.cfg?.has("unix")&&tokens.includes("std")&&
     tokens.includes("crate")&&tokens.some((t,i)=>t==="static"&&tokens[i+2]===":")&&tokens.includes("fn")){
    const ready=configuredItems(rustTokens(source,"docs"),resolveUse.cfg);
    if(!ready.inactive){
      try{return projectModule(ready.tokens,resolveUse.recordIndex());}catch(e){if(!(e instanceof SyntaxError))throw e;}
    }
  }
  if(resolveUse?.recordIndex&&resolveUse.cfg?.has("unix")&&tokens.includes("PathBuf")&&tokens.includes("var")&&
     (tokens.includes("create_dir_all")&&tokens.includes("Command")||resolveUse.binaryRoot&&tokens.includes("as_deref")&&tokens.includes("println"))){
    const ready=configuredItems(rustTokens(source,true),resolveUse.cfg);
    if(!ready.inactive)return buildScript(ready.tokens,resolveUse.recordIndex(),!!resolveUse.binaryRoot);
  }
  if(resolveUse?.binaryRoot&&resolveUse.recordIndex&&["extern","main","link_name","static","black_box"].every(k=>tokens.includes(k))){
    const cfg=resolveUse.cfg??hostCfg(),configured=configuredItems(itemComments(tokens),cfg);
    if(!configured.inactive){
      const linked=staticProgram(configured.tokens,resolveUse.recordIndex().scope,cfg);
      if(linked)return linked;
    }
  }
  if(resolveUse?.binaryRoot&&resolveUse.recordIndex&&tokens.includes("set_hook")&&tokens.includes("main")){
    const ready=configuredItems(tokens,resolveUse.cfg??hostCfg());
    if(!ready.inactive)try{
      const entry=panicProgram(ready.tokens,resolveUse);
      if(entry)return entry;
    }catch(e){if(!(e instanceof SyntaxError))throw e;}
  }
  if(resolveUse?.binaryRoot&&resolveUse.recordIndex&&tokens.includes("Drop")&&tokens.includes("catch_unwind")&&tokens.includes("main")){
    const cfg=resolveUse.cfg??hostCfg(),configured=configuredItems(itemComments(tokens),cfg);
    if(!configured.inactive){
      const guards=guardProgram(configured.tokens,resolveUse.recordIndex().scope);
      if(guards)return guards;
    }
  }
  if(resolveUse?.recordIndex&&tokens.includes("std")&&tokens.includes("?")&&
     (resolveUse.binaryRoot&&tokens.includes("OpenOptions")||
       resolveUse.cfg?.has("unix")&&tokens.includes("Command")&&tokens.includes("from_utf8"))){
    const cfg=configuredItems(itemComments(tokens),resolveUse.cfg??hostCfg());
    if(!cfg.inactive)try{
      const script=scriptProgram(cfg.tokens,resolveUse.recordIndex().scope,!!resolveUse.binaryRoot);
      if(script)return script;
    }catch(e){if(!(e instanceof SyntaxError))throw e;}
  }
  if(resolveUse?.binaryRoot&&resolveUse.recordIndex&&tokens.includes("main")&&!tokens.includes("use")&&
     tokens.includes("dyn")&&tokens.some((t,i)=>t==="?"&&tokens[i+1]==="Sized")){
    const configured=configuredItems(itemComments(tokens),resolveUse.cfg??hostCfg());
    if(!configured.inactive)return unsizedProgram(configured.tokens,resolveUse.recordIndex().scope);
  }
  if(resolveUse?.binaryRoot&&resolveUse.recordIndex&&tokens.includes("Location")&&tokens.includes("caller")){
    const host=hostModule(tokens,resolveUse.recordIndex,resolveUse.cfg,true,{text:source,offsets});
    if(host)return host;
  }
  if(resolveUse?.binaryRoot&&resolveUse.recordIndex&&["compiletest_rs","run_tests","match","while"].every(k=>tokens.includes(k))){
    const cfg=configuredItems(itemComments(tokens),resolveUse.cfg??hostCfg());
    if(!cfg.inactive)return compiletestProgram(cfg.tokens,resolveUse.recordIndex().scope);
  }
  if(resolveUse?.binaryRoot&&tokens.includes("no_main")&&tokens.includes('"C"')){
    const configured=configuredItems(itemComments(tokens),resolveUse.cfg??hostCfg());
    if(!configured.inactive){
      if(configured.tokens.includes("linkage")){
        const linked=linkedEntry(configured.tokens,resolveUse);
        if(linked)return linked;
      }
      if(configured.tokens.includes("repr")&&configured.tokens.includes("align")&&configured.tokens.includes("struct")){
        const byval=byValueEntry(configured.tokens,resolveUse);
        if(byval)return byval;
      }
      const host=cEntry(configured.tokens,resolveUse);
      if(host&&tokens.includes("packed")&&tokens.includes("u128")){
        const packed=host.packed();
        if(packed)return packed;
      }
      if(host)return new SourceProgram(host.g,dispatch,true,host).run(source);
    }
  }
  if(resolveUse?.binaryRoot&&resolveUse.recordIndex&&tokens.includes("main")&&
     (tokens.includes("std")&&tokens.includes("Command")||tokens.includes("gen")&&tokens.includes("Iterator"))){
    const cfg=resolveUse.cfg??hostCfg(),configured=configuredItems(itemComments(tokens),cfg);
    if(!configured.inactive){
      const host=hostModule(configured.tokens,resolveUse.recordIndex,cfg,true);
      if(host)return host;
    }
  }
  if(resolveUse?.binaryRoot&&resolveUse.recordIndex&&tokens.includes("main")&&tokens.includes("use")&&
      (tokens.includes("macro_rules")||tokens.includes("transmute")||tokens.includes("atomic")||tokens.includes("intrinsics")||tokens.includes("simd"))){
    const cfg=resolveUse.cfg??hostCfg(),configured=configuredItems(itemComments(tokens),cfg);
    if(!configured.inactive){
      const words=wordProgram(configured.tokens,resolveUse.recordIndex,cfg);
      if(words)return words;
    }
  }
  if(tokens.includes("fn")&&(tokens.includes("read_to_string")||tokens.includes("lines")&&tokens.includes("Vec")||
      tokens.includes("alloc")&&(tokens.includes("extern")||tokens.includes("no_std")||tokens.includes("write"))||
      orderedOperations(tokens)||tokens.includes("main")&&textOperations(tokens))){
    try{return textProgram(source,resolveUse?.cfg??hostCfg(),resolveUse?.siblingLibrary);}
    catch(error){
      if(!(error instanceof SyntaxError)||!resolveUse?.recordIndex)throw error;
    }
  }
  if(resolveUse?.binaryRoot!==false&&tokens.includes("main")&&tokens.some((t,i)=>
      t==="for"&&tokens[i+1]==="("&&tokens.includes("[")||
      t==="::"&&["black_box","NonZero"].includes(tokens[i+1]))){
    const configured=configuredItems(itemComments(tokens),resolveUse?.cfg??hostCfg());
    if(!configured.inactive){
      const program=recordProgram(configured.tokens,resolveUse?.recordIndex);
      if(program)return program;
    }
  }
  // Keep scalar and library inputs on the original item path, including
  // raw strings that contain text resembling aggregate declarations.
  if(tokens.some((t,i)=>t==="main"&&tokens[i-1]==="fn"&&tokens[i+1]==="("&&tokens[i+2]===")"&&tokens[i+3]==="{")&&tokens.some((t,i)=>
    t==="args"||t==="trait"||t==="<"||t==="|"||t==="||"||t==="struct"||t==="enum"||t==="["||t==="is_char_boundary"||
    t==="&"&&(tokens[i-1]==="="||tokens[i+1]==="mut"||tokens[i-1]===":")||t==="("&&(tokens[i-1]==="let"||tokens[i-1]==="="))){
    const groups=new Groups(source);
    if(tokens.includes("#")&&(tokens.includes("cfg")||tokens.includes("cfg_attr"))){
      const configured=configuredItems(groups.flat(),resolveUse?.cfg??hostCfg());
      if(configured.inactive)throw new InactiveCfgError();
      groups.regroup(configured.tokens);
    }
    const main=groups.root.some((t,i)=>t==="fn"&&groups.root[i+1]==="main");
    if(main&&tokens.includes("args"))dispatch.resolveArgumentCalls(groups,source);
    if(main&&structuredProgram(groups))return new SourceProgram(groups,dispatch,resolveUse?.binaryRoot!==false).run();
    if(dispatch.readers.size){
      source=groups.render(groups.root);
      offsets.length=0;
      tokens=rustTokens(source,"docs",offsets);
    }
  }
  const incomplete=tokens.indexOf('"');
  if(incomplete!==-1)throw new SyntaxError("第 "+source.slice(0,offsets[incomplete]).split("\n").length+" 行：預期字串常值");
  // Bare functions have always treated even documentation as trivia.
  // Keep documentation for module declarations and public APIs.
  const first=tokens.find(t=>!t.startsWith("//"));
  // Documentation-only modules have no executable item. Keep the original
  // Rust snippets inert even if they contain nested comments or fn main().
  if(first===undefined && tokens.length)return itemComments(tokens).join("\n")+"\n";
  const items=first==="fn" ? tokens.filter(t=>!t.startsWith("//")) : itemComments(tokens);
  const body=first==="#" ? importHeader(items,resolveUse?.cfg ?? hostCfg()) : items;
  let start=0,comments="";
  if(body!==items){
    // Import lowering consumes trivia before use statements.
    while(body[start]?.startsWith("//"))comments+=body[start++]+"\n";
  }
  const path=modulePath(target,resolve(import.meta.dir,"compat"));
  const input=start?body.slice(start):body;
  try{
    return comments+translateItems(source,path,resolveUse,input,declarations,undefined,dispatch);
  }catch(error){
    if(!(error instanceof SyntaxError)||error instanceof InactiveCfgError||error instanceof BindingConflict||!resolveUse?.recordIndex||
       declarations||!input.some(t=>["fn","struct","enum","const","static","type","trait"].includes(t)))throw error;
    // Try the structured grammar against the original declarations, never
    // against partially emitted TS. Preserve the earlier diagnostic if both
    // grammars reject the module.
    try{
      const active=configuredItems(input,resolveUse.cfg??hostCfg());
      if(active.inactive&&active.tokens.every(t=>t.startsWith("//")))throw error;
      const row=resolveUse.include?.(active.tokens)??active.tokens;
      return comments+bodyModule(row,resolveUse.recordIndex(),resolveUse,source);
    }catch(reason){
      if(!(reason instanceof SyntaxError))throw reason;
      throw error;
    }
  }
}

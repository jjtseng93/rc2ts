import {implementationItems} from "./associated-impl-syntax";
import {enumLookups,finiteEnum} from "./enum-lookup";
import {enumMask} from "./enum-mask";
import type {Row} from "./item-syntax";
import {lexerRuntime} from "./lexer-rows";
import {pairFactories} from "./pair-factories";
import {memberName} from "./record-fields";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

// A unit-token vocabulary with two literal lookup tables, a pair macro,
// and a copyable bitset. All indexes are resolved in the original scope.
export function expectationTable(tokens:Row,resolve:ResolveUse,compat:string){
  if(!resolve.recordIndex||!tokens.includes("trailing_zeros")||!tokens.includes("u128")||
     !tokens.includes("macro_export")||!tokens.includes("TokenKind")||!tokens.includes("size_of_val"))return;
  const plan=implementationItems(tokens,["enum","macro_rules","struct","impl"]);
  if(!plan)return;
  const {notes,groups,items}=plan;
  if(items.map(x=>x.kind).join()!=="enum,macro_rules,impl,struct,struct,macro_rules,struct,impl,struct,impl")return;
  const [variants,rule,methods,token,keyword,macro,storage,impl,cursor,iterator]=items;
  const scope=resolve.recordIndex().scope,uses=groups.flat();
  need(uses.length===4&&uses.every(u=>!u.glob&&!u.selfImport&&u.local===u.path.at(-1)&&
    ["rustc_ast::token::TokenKind","rustc_span::symbol::kw","rustc_span::symbol::sym",
      "rustc_span::symbol::Symbol"].includes(u.path.join("::")))&&new Set(uses.map(u=>u.local)).size===uses.length,
    "unsupported expectation imports");
  need(scope.find(["Symbol"])?.symbolType&&["Option","Some","None","String","Iterator","format","size_of_val","assert_eq","panic"]
    .every(id=>scope.prelude(id))&&["bool","u32","u128"].every(id=>scope.primitive(id)),"unresolved expectation bindings");
  function symbol(ns:string,name:string){
    const value=scope.find([ns,name])?.symbolValue;
    need((ns==="kw"||ns==="sym")&&value!==undefined,"unresolved symbol "+name);
    return ns==="kw"?"kw."+memberName(name):JSON.stringify(value);
  }
  const {kind,names,ts}=finiteEnum(variants,notes);
  return [`import { token as tok, type TokenKindValue as TokenKind, kw } from "${lexerRuntime}";
import { type Symbol, Some, None, type Option, u128, assert_eq, unwrapOption } from "${compat}";`,
    ts,enumLookups(kind,names,rule,methods,notes,symbol),
    pairFactories(scope,kind,names,notes,token,keyword,macro,symbol),
    enumMask(kind,storage,impl,cursor,iterator,notes)].join("\n\n")+"\n";
}

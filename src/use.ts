import type { TuplePattern } from "./tuple-enum";
import type { IndexConstant } from "./index-type";
import { groupEnd, identifierName, identifierToken } from "./rust-tokens";

// A later renderer may understand more syntax. It must never erase a
// contradiction already established by the shared module resolver.
export class BindingConflict extends SyntaxError {}

// Keep the Rust path until name resolution. A glob imports names into scope,
// whereas a grouped self imports the module under its own name.
export type Visibility = "" | "pub" | "crate" | "super" | "self" | `in ${string}`;
export type Use = { path: string[]; local: string; vis: Visibility; glob: boolean; extern?: boolean; group?:number; selfImport?:boolean; enumNamespace?:boolean; renamed?:boolean };
export type ModuleDecl = { name: string; vis: Visibility; path?: string; body?: string[]; includeDir?:string; comments?:string[] };
export type EnumLayout = "mixed" | "payload" | "tuple" | "methods";
export type Directives = {
  uses: Use[];
  modules: ModuleDecl[];
  outer?: Use[][];
  isolatedNames?:Set<string>;
  enclosingImports?:Use[];
  enclosingModules?:Map<string,Use>;
  compat?:Set<string>;
  mixedImport?:boolean;
  runtimeGroup?:boolean;
  markerBounds?:boolean;
  signatureOnly?:boolean;
  signatureGroup?: (body:string)=>{path:string; write:()=>void};
  localTypeGroup?: {path:string; write:(body:string)=>void};
  tupleConstructors?:boolean;
  groupedVariants?:Set<string>;
  emptyVectors?:Set<string>;
  vectorWrapper?:boolean;
  displayRecord?:import("./record-display").DisplayRecord;
  flagCalls?:Set<string>;
  bugCalls?:Set<string>;
  payloadTypes?:Set<string>;
  receiverTypes?:Set<string>;
  derives?:Set<string>;
  helperDerives?:Set<string>;
  helperConstants?:Set<string>;
  fieldReads?:Map<string,Set<string>>;
  onlyUses?:boolean;
  publicFacade?:boolean;
  onlyBoundAliases?:boolean;
  compositeImports?:Set<string>;
  payloadExports?:string;
  unusedSelf?:Set<Use>;
  valueUses?:Set<string>;
  indexMethods?:Set<string>;
  symbols?:Map<string,Map<string,string>>;
  enumSymbols?:{modules:Set<string>;methods:Set<string>;aliases:Map<Use,string>};
  stringImports?:(helpers:string[])=>string;
  recordConstants?:Map<string,Set<string>>;
  globReferences?:Set<string>;
  packageNamespaces?:Map<string,string>;
  lifetimeUses?:Map<string,Set<number>>;
  typeUses?:Map<string,Set<number>>;
  signatureArities?:Map<string,Set<number>>;
  methodImpl?:{name:string;localTrait:boolean;importedReceiver?:string;inline:Map<string,string>;methods:Map<string,number>};
  enumDefaults?:Set<string>;
  enumCalls?:Map<string,Set<string>>;
  inheritedEnums?:Set<string>;
  associatedIndex?:boolean;
  associated?:Map<string,Set<string>>;
  supertraits?:Map<string,"translated"|"accessor">;
  traitTypes?:Set<string>;
  afterDefinition?:Map<string,string[]>;
};
export type RecordMethodRef={spec:string;result:string;method:import("./record-method").RecordMethod;emit:()=>void};
export type ResolveUse = {
  (items: Directives, after: string[], nested?: string[], block?: string[], hoisted?: string[]): string[];
  compatPath?:string;
  testChildUses?:(name:string)=>boolean;
  cRuntimePath?:string;
  // Undefined for a standalone input without an indexed crate.
  binaryRoot?:boolean;
  siblingLibrary?:(name:string)=>import("./text-program").LibrarySource|undefined;
  // Explicit --fragments share a Rust scope but retain independent outputs.
  joinedParts?:()=>{spec:string;current:boolean;load:()=>string|undefined}[];
  // An indexed module can validate restricted items even without imports.
  visibilityLimit?:(vis:Visibility,nested:string[])=>void;
  recordImpl?:(tokens:string[])=>string|undefined;
  recordIndex?:()=>import("./record-index").RecordIndex;
  recordNamespace?:(name:string,fields:ReadonlyMap<string,string>)=>string|undefined;
  isSymbol?:(binding:Use)=>boolean;
  symbolValue?:(binding:Use,id:string)=>string|undefined;
  constantTable?:(table:import("./constant-table").ConstantTable)=>string;
  checkedConstants?:(plan:import("./constant-table").CheckedConstants)=>string;
  providerTypes?:(plan:import("./query-provider").ProviderModule)=>string;
  crateFields?:(modules:ReadonlyMap<string,string>)=>string;
  markerTrait?:(plan:import("./marker-trait").MarkerPlan)=>string;
  implPath?:(path:string[],nested:string[],kind:"trait"|"receiver"|"inherent")=>{arity:number;lifetimes:number;local:boolean};
  appliedAlias?:(name:string,source:string,uses:Use[])=>string|undefined;
  qualified?: (path:string[],nested:string[],type:boolean,frames:Use[][],binding?:Use,recordField?:boolean,regionAlias?:boolean)=>
    {name:string; staticArity?:number; layout?:EnumLayout; unitStruct?:boolean; stringValue?:boolean; generic?:boolean; recordParams?:{regions:number;types:number}; binding?:Use; packageType?:{spec:string;crateModule?:string;compiler?:boolean;namespace?:string;qualified?:{member:string;root:()=>string};arity:number;minimum:number;lifetimes:number}}|undefined;
  deriveType?:(binding:Use,group?:Use[])=>{spec:string;name:string;attribute:boolean}|undefined;
  isDerive?: (name:string,nested:string[],helper?:string)=>boolean;
  primitiveStr?:(nested:string[],binding?:Use)=>boolean;
  stringValue?:(name:string,nested:string[],uses:Use[],frames:Use[][])=>boolean;
  unitValue?:(name:string,nested:string[],uses:Use[],frames:Use[][])=>boolean;
  globConstant?:(name:string,uses:Use[])=>string|undefined;
  globType?: (name:string,nested:string[],globs:Use[])=>boolean;
  compositeAlias?:(name:string,region:string,body:string[],uses:Use[])=>{code:string;namespace:string;imports:string[];consumed:Set<string>;path:string;members:Set<string>;providers:Set<string>;
    queries:Map<string,{field:string;key:string;spec:string;name:string}>;fields:Set<string>;basis:string};
  contextTrait?:(body:string[],regions:string[],uses:Use[])=>{
    imports:string[];project:(helpers:string[],views:Map<string,string>)=>string[];
    predicateSpec:(type:string,method:string)=>string|undefined;
    contextProviders:Use[];
    record?:(b:import("./record-index").RecordBinding)=>string|undefined;
    contextCall:(name:string,args:string[],implicit:boolean)=>string;
    parentTransform:(name:string,field:string,mutable:boolean,effect?:boolean)=>string;
    boundTypes:Map<string,{arity:number;minimum:number;lifetimes:number}>;
    consumed:Set<string>;slot:string;alias:string;region:string;fields:Set<string>;parts:string[];
  };
  recordFactory?:(binding:Use,derived:boolean)=>import("./record-defaults").RecordFactory|undefined;
  boxedUnit?:(path:string[],binding:Use,key:string)=>string|undefined;
  factoryModule?:(source:string,pair:boolean)=>string;
  associatedBound?:(name:string,binding?:Use)=>boolean;
  stringField?:(nested:string[])=>boolean;
  vectorField?:(nested:string[])=>boolean;
  boxedSlice?:(nested:string[])=>boolean;
  stringResult?:(nested:string[])=>boolean;
  boxedInput?:(binding:Use)=>{spec:string;name:string}|undefined;
  standardIdentity?:(binding:Use)=>"sharedBytes"|"copyEnum"|"never"|"boxedAny"|"boxedTrait"|undefined;
  standardBound?:(path:string[],binding?:Use,kind?:"iterator"|"auto",siblings?:Use[])=>{spec:string;name:string;empty:boolean;marker?:boolean;asBase?:()=>void}|undefined;
  standardPrelude?:(nested:string[],names:string[],globs?:Use[])=>boolean;
  implicitType?: (name:string,nested:string[],trait?:boolean)=>Use|undefined;
  integerPattern?:(binding:Use,fields:string[])=>boolean;
  fieldAction?:(receiver:Use,field:string,method:string,trait:string,slot:string,dest:Use,flags:Use)=>
    {name:string;type:string}|undefined;
  recordMethod?:(receiver:Use,method:string,argument:Use,uses:Use[])=>RecordMethodRef|undefined;
  borrowedPredicate?:(binding:Use,method:string,field?:string)=>boolean;
  genericField?:(binding:Use,field:string,argument:string,expected?:string|Use)=>boolean;
  flags?:(binding:Use)=>{members:ReadonlySet<string>;contains:boolean}|undefined;
  checkedConstructor?:(binding:Use,method:string)=>import("./record-constants").CheckedConstructor|undefined;
  hasRecordConstants?:(binding:Use)=>boolean;
  indexType?: (name:string,binding:Use|undefined,globs:Use[])=>ReadonlyMap<string,IndexConstant>|undefined;
  tupleDispatch?:(binding:Use,uses:Use[])=>Map<string,string[]>|undefined;
  enumAccessor?:(receiver:Use,method:string,result:Use)=>boolean;
  enumClosure?:(path:string[],receiver:Use,method:string,uses:Use[])=>{
    spec:string;parameter:string;captured:string;result:string;variants:string[]
  }|undefined;
  guardedCall?:(binding:Use)=>{spec:string;code:string;source:string}|undefined;
  fieldPath?:(parents:Use[],method:string,fields:string[],binding:Use)=>{path:string[];name:string;type:string}|undefined;
  predicate?:(parents:Use[],receiver:Use,method:string,args:string[])=>string[]|undefined;
  supertrait?:(binding:Use,basis:Use)=>"translated"|"accessor"|undefined;
  localIndex?: (path:string[],args:string[])=>{
    name:string; max:string; constants:Map<string,string>; associated:ReadonlyMap<string,IndexConstant>; emit:()=>string;
  }|undefined;
  sliceElement?: (name:string,nested:string[],uses:Use[],frames:Use[][])=>"char"|"str"|undefined;
  recordLiteral?:(path:string[],nested:string[],uses:Use[],frames:Use[][])=>ReadonlyMap<string,string>|undefined;
  recordVariant?: (name:string,variant:string,nested:string[])=>boolean;
  tuplePattern?: (name:string,nested:string[],uses:Use[])=>TuplePattern|undefined;
  regionType?: (name:string,nested:string[],regions:string[],args:number,binding?:Use)=>boolean|{regions:number;types:number};
  enumLayout?: (name:string,nested:string[],signature?:boolean,uses?:Use[])=>EnumLayout|undefined;
  dispatchVariants?:(binding:Use,debug:boolean)=>readonly string[]|undefined;
  enumPattern?:(path:string[],uses:Use[])=>{constructor:string|undefined;members:ReadonlySet<string>}|undefined;
  unitMember?:(binding:Use,id:string)=>boolean;
  discriminant?:(name:string,member:string,nested:string[],uses:Use[],frames:Use[][])=>number|undefined;
  unitVariants?: (name:string,nested:string[],use?:Use,globs?:Use[])=>readonly string[]|undefined;
  unitPattern?: (name:string,parts:string[],nested:string[],frames:Use[][])=>string|undefined;
  include?: (tokens:string[])=>string[];
  includePeer?:(consumer:string,required:readonly (readonly [string,string])[])=>
    {scope:import("./record-index").RecordScope;source:string;ts:string;spec:string}|undefined;
  cfg?: ReadonlySet<string>;
};

export function readDirective(tokens: string[], start: number, output: Directives,
  onBinding?:(use:Use,leaf:number,alias?:number)=>void,
  onPrefix?:(path:string[],segment:number)=>void): number {
  let i = start;
  function skipComments() {
    while (tokens[i]?.startsWith("//")) i++;
  }
  function take(s: string) {
    skipComments();
    if (tokens.at(i) !== s) return false;
    i++;
    return true;
  }
  function expect(s: string) {
    if (!take(s)) throw new SyntaxError("匯入預期 " + s);
  }
  function ident() {
    skipComments();
    // Only the macro expander can produce this single synthetic token.
    if (tokens[i]?.startsWith("$crate:")) return tokens[i++];
    if (!identifierToken(tokens[i])) throw new SyntaxError("預期模組或項目名稱");
    return identifierName(tokens[i++]);
  }
  let file: string | undefined;
  if (tokens[i] === "#" && tokens[i + 2] === "path") {
    expect("#"); expect("["); expect("path"); expect("=");
    if (!tokens[i]?.startsWith('"')) throw new SyntaxError("path 需要字串常值");
    file = tokens[i++].slice(1, -1);
    expect("]");
  }
  const vis = flatVisibility(tokens, i);
  i = vis.end;
  if (take("mod")) {
    const name = ident();
    let body: string[] | undefined;
    if (tokens[i] === "{") {
      const end = groupEnd(tokens,i);
      body = tokens.slice(i+1,end-1);
      i = end;
    } else expect(";");
    output.modules.push({name, vis: vis.scope, path: file, body});
    return i;
  }
  if (take("extern") && take("crate")) {
    const name = ident(),leaf=i-1;
    const renamed=take("as");
    const local = renamed ? ident() : name;
    const alias=renamed ? i-1 : undefined;
    if (local === "self") throw new SyntaxError("extern crate self 需要別名");
    expect(";");
    const use={path:name === "self" ? ["crate"] : ["",name], local, vis:vis.scope, glob:false, extern:true};
    output.uses.push(use);
    onBinding?.(use,leaf,alias);
    return i;
  }
  i = vis.end;
  if (!take("use")) return start;
  if (file !== undefined) throw new SyntaxError("path 只適用於 mod");
  function tree(prefix: string[], grouped: boolean) {
    const path = prefix.slice();
    if (take("::")) {
      if (prefix.length) throw new SyntaxError("絕對路徑不得接在模組名稱之後");
      path.push("");
    }
    while (true) {
      if (take("{")) {
        // rustc checks an empty prefix group as a private `self as _`.
        // There is no source leaf or alias for the position callbacks.
        if (take("}")) {
          if (path.at(-1)) output.uses.push({path,local:"_",vis:"",glob:false,group:start,selfImport:true});
          return;
        }
        let seenSelf = false;
        while (!take("}")) {
          if (tokens.at(i) === "self" && tokens[i+1] !== "::") {
            if (seenSelf) throw new SyntaxError("重複的 self 匯入");
            seenSelf = true;
          }
          tree(path, true);
          if (!take(",")) { expect("}"); break; }
        }
        return;
      }
      if (take("*")) {
        const use={path, local: "", vis: vis.scope, glob: true};
        output.uses.push(use);
        onBinding?.(use,i-1);
        return;
      }
      const name = ident(),leaf=i-1;
      if (take("::")) {
        if (name==="self" && path.length) throw new SyntaxError("self 只能位於路徑開頭或末端");
        path.push(name);
        onPrefix?.(path.slice(),leaf);
        continue;
      }
      // A terminal self selects the prefix, or the current module if bare.
      if (name !== "self" || !path.length) path.push(name);
      const renamed=take("as");
      const local = renamed ? ident() : path.at(-1)!;
      if (!local || local.startsWith("$crate:") || ["crate","self","super"].includes(local)) throw new SyntaxError("路徑關鍵字需要別名");
      const use={path, local, vis: vis.scope, glob: false, group:grouped ? start : undefined, selfImport:name==="self"};
      output.uses.push(use);
      onBinding?.(use,leaf,renamed ? i-1 : undefined);
      return;
    }
  }
  tree([], false);
  expect(";");
  return i;
}

// In a tuple struct, pub (A, B) is a public field of tuple type.
// Only the explicit Rust visibility forms consume the parentheses.
export function publicTupleField(row:string[],i=0){
  return row[i]==="pub"&&(row[i+1]!=="("||row[i+2]!=="in"&&
    !(["crate","self","super"].includes(row[i+2])&&row[i+3]===")"));
}

export function visibility(tokens: string[], i: number, groups?:{body(id:string):string[]}): {scope: Visibility; end: number} {
  if (tokens[i] !== "pub") return {scope: "", end: i};
  if(groups&&tokens[i+1]?.startsWith("(")){
    const {scope}=flatVisibility(["pub","(",...groups.body(tokens[i+1]),")"],0);
    return {scope,end:i+2};
  }
  return flatVisibility(tokens,i);
}

// The flat parser receives ordinary token arrays and never needs a group resolver.
function flatVisibility(tokens:string[],i:number):{scope:Visibility;end:number}{
  if (tokens[i] !== "pub") return {scope: "", end: i};
  if (tokens[i+1] !== "(") return {scope: "pub", end: i+1};
  const end = tokens.indexOf(")", i+2);
  if (end < 0) throw new SyntaxError("未結束的可見性");
  const scope = tokens.slice(i+2,end);
  if (scope.length === 1 && ["crate","super","self"].includes(scope[0])) {
    return {scope: scope[0] as Visibility, end: end+1};
  }
  if (scope[0] === "in" && scope.length>=2 && scope.length%2===0) {
    let path="";
    for(let p=1;p<scope.length;p++){
      const token=scope[p];
      if(p%2?!identifierToken(token):token!=="::")throw new SyntaxError("不支援的可見性");
      path+=identifierName(token);
    }
    return {scope:`in ${path}`,end:end+1};
  }
  throw new SyntaxError("不支援的可見性");
}

export const bootstrap = new Map([
  ["rustc_span::Symbol", "type Symbol = string;"],
  ["rustc_span::sym", 'const sym = { main: "main" } as const;'],
]);

export const bootstrapUse: ResolveUse = ({uses, modules}) => {
  if (modules.length) throw new SyntaxError("mod 需要來源模組索引");
  return uses.map(({path, local, vis, glob}) => {
    const key = path.join("::");
    const decl = bootstrap.get(key);
    if (!decl || glob || vis || local !== path.at(-1)) throw new SyntaxError("尚未解析匯入 " + key);
    return decl;
  });
};

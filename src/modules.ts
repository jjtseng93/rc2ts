import {recursiveChoiceHeader} from "./recursive-choices";
import {syntaxHeader} from "./syn-header";
import {metadataAttribute} from "./item-attributes";
import {pointerProvider} from "./pointer-tables";
import {layoutInterface} from "./layout-query-records";
import {packedExport} from "./abi-family";
import {levelExport} from "./level-records";
import {tupleExports} from "./tuple-exports";
import {exportedComponents} from "./numeric-component";
import type {DependencyPins,LockWorkspace} from "./source-options";
import { renderMarkers } from "./marker-trait";
import {absoluteDeriveQuote,deriveHandlers,deriveHandler,deriveImplQuote,deriveParameterQuote,deriveShape} from "./derive-quote";
import {variantExpression} from "./callback-shape";
import {attributeFieldRoute,attributeRule} from "./attribute-fields";
import {callbackTemplate,macroPathContexts,namedRules,type MacroContext} from "./macro-path-context";
import {fileImportContexts,importKeyword,tokenImportContext,pathIdentifier,retainsFunctionScope,leadingSeparator,definingMacroCall,expandedPatternPaths,expandedBlockTypes,importPosition,localEnumAt,pathContext,positionedPath,attributeInputContext,qualifiedMember,tokenPathContext} from "./path-context";
import {restrictedTupleConstructor,matchesReceiver,blanketImpl,constrainedBlanket,parameterBounds,projectionBounds,supertraitPaths,selfType,aliasReceiver,namedTraitImpl,hasStaticMethod,indexInherentFunctions,traitValues,type InherentFunctions} from "./associated-functions";
import {factoryModule,renderFactories} from "./record-impl";
import {enumImplStart} from "./enum-methods";
import {aggregateBrand} from "./aggregate-inputs";
import {aliasBrand,aliasHeader} from "./const-alias-arms";
import {declaration,inlineBody,recordDeclarations,testProviderTokens,type Declaration,type RecordScope,type RecordBinding} from "./record-index";
import { cRecords } from "./c-records";
import {constantTable,type ConstantTable} from "./constant-table";
import { defaultFields, recordFactory } from "./record-defaults";
import {querySignature,inherentMethod,inherentSignature,providerContext,localQuery,localKeyType,hasKeyConversion} from "./query-provider";
import { appliedAlias, compactShape, namedFields, contextFields, sharedFields, slotImpl, slotType, genericTuple, traitSlots, tupleConstructors, tupleShape } from "./generic-tuple";
import { guardedCall, matchesInner, renderGuarded, type GuardedCall } from "./guarded-call";
import {deriveDisplay} from "./record-display";
import { builderActions } from "./field-method";
import { pairedRecord, recordMethods, renderRecordMethod, type RecordMethod } from "./record-method";
import { borrowedTarget, genericHeader, inherentPredicates, regionAlias } from "./borrowed-target";
import { enumDispatch, renderDispatch, type EnumDispatch } from "./enum-dispatch";
import { flagInfo, flagName, type FlagInvocation } from "./bitflags";
import { checkedConstructors, type CheckedConstructor, scalarRecord, recordConstants, recordModule, type RecordConstant } from "./record-constants";
import { BoundReader, contextBinding, contextResult, methodOffset } from "./trait-bounds";
import { checkSimilarity } from "./similarity";
import { associatedTypes, traitIntersection } from "./associated-types";
import { orderableIndex,indexType, indexBrand, indexModule, indexConstants, type IndexConstant } from "./index-type";
import {tupleArity} from "./payload-enum";
import { genericChoice, tupleFields, tupleMembers, tupleObject, indexedTuple, tupleProjection, type TuplePattern } from "./tuple-enum";
import { packageTypes, type PackageTypeUsers } from "./package-types";
import { constantModule, integerLiteral, integerText, type IntegerLiteral } from "./package-constants";
import { macroEnumPattern, macroEnum } from "./macro-enum";
import { comparisonOrdering, literalMatch, enumWithMatches, type LiteralMatch, matchesNumericEnum, numericEnum, packageEnum } from "./unit-enum";
import {releaseFlagPath} from "./flag-paths";
import { projectedTypes, borrowedField, enumNamespaces, generatedImports, opaqueDeclarations, typeParameters, type AppliedDefault, type EnumNamespace, type ForwardMember } from "./declaration-imports";
import { activatePackages, type DependencyTables, type PackageFeatures, type Edge } from "./features";
import { containsAlias, projectAliases, type ModuleAlias } from "./module-paths";
import { integrationTests, standaloneTargets, type AuditTargets } from "./audit-targets";
import { characterConstructor, symbolTokens, symbolRanges, type SymbolRange } from "./symbol-imports";
import { queryArguments } from "./query-imports";
import { traitExpander } from "./trait-imports";
import { quoteExpander, tryTemplate } from "./quote-imports";
import { publishedIndex } from "./published";
import {generatedItems,outFilename} from "./build-imports";
import { procSections, sectionNames, callbackItems, procCallback, forwarded, procInput, procShape, type ProcInput } from "./proc-imports";
import { type Rule, type RuleUse, importRules, expandImports, builtinMacroKinds, definingHelper, definingCrateImports, selectImportRule, argumentMarker, emittedArgument } from "./macro-imports";
import { identifierName, identifierToken, enumBody, stringItemEnd, constSliceElement, cfgMatches, configure, CoreCfg, groupEnd, hostCfg, targetTriple, itemEnd, rustTokens, tsName } from "./rust";
import { existsSync, realpathSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { BindingConflict, bootstrap, bootstrapUse, readDirective, visibility, type Directives, type EnumLayout, type ResolveUse, type Use, type Visibility } from "./use";
import {linkedSpecifier} from "./linked-schema";
import {bitSetSpecifier} from "./bit-set-contract";
import { matchesTraitType, translateItems } from "./items";

// Match the external declaration reached by Rust resolution. Local modules
// and arbitrary crates with the same final identifier are not builtins.
const compatSpecifier="@rc2ts/compat";
const ffiSpecifier="@rc2ts/ffi";
const cRuntimeSpecifier="@rc2ts/c";
const collectionsSpecifier="@rc2ts/collections";
const flowSpecifier="@rc2ts/flow";
const lexerSpecifier="@rc2ts/lexer";
const expansionSpecifier="@rc2ts/expand";
const radixSpecifier="@rc2ts/radix";
const idxSpecifier="@rc2ts/idx";
const columnSpecifier="@rc2ts/collections/columns";
const snapshotSpecifier="@rc2ts/snapshot";
const mirSpecifier="@rc2ts/mir";
const branchParserSpecifier="@rc2ts/expand/parser";
const nicheSpecifier="@rc2ts/compat/niche";
const intervalCompatSpecifier="@rc2ts/compat/range";
const displaySpecifier="@rc2ts/fmt";
const sourceRuntimeSpecifier="@rc2ts/source";
const formatAstSpecifier="@rc2ts/format-ast";
const deriveBuilderSpecifier="@rc2ts/expand/derive";
const matchSpecifier="@rc2ts/collections/match";
const rangeSpecifier="@rc2ts/collections/range";
const taggedSpecifier="@rc2ts/collections/tagged";
const edgeSpecifier="@rc2ts/collections/edge";
const wordSpecifier="@rc2ts/collections/word";
const sliceSpecifier="@rc2ts/slice";
const termSpecifier="@rc2ts/term";
const argsSpecifier="@rc2ts/args";
const synSpecifier="@rc2ts/syn";
const hostSpecifier="@rc2ts/host";
const tokenRuntimeSpecifier="@rc2ts/token-compat";
// Independent runtime entry points share dependency discovery and lifetime.
// Each key is stable across incremental rebuilds and standalone directories.
const namedRuntimes=[
  {key:"pointerRuntimeUsers",spec:"@ptr",entry:"std-ptr.ts"},
  {key:"iterRuntimeUsers",spec:"@rc2ts/std-iter",entry:"std-iter.ts"},
  {key:"casesRuntimeUsers",spec:"@rc2ts/std-cases",entry:"std-cases.ts"},
  {key:"pullRuntimeUsers",spec:"@rc2ts/std-pull",entry:"std-pull.ts"},
  {key:"scannerRuntimeUsers",spec:"@rc2ts/scanner-runtime",entry:"scanner-runtime.ts",parser:true},
  {key:"panicRuntimeUsers",spec:"@rc2ts/panic",entry:"panic.ts"},
  {key:"scalarIntRuntimeUsers",spec:"@rc2ts/scalar-int",entry:"scalar-int.ts"},
  {key:"fluentSyntaxUsers",spec:"@rc2ts/ftl",entry:"host-fluent-tree.ts"},
  {key:"synParseUsers",spec:"@rc2ts/syn-parse",entry:"host-syn-parse.ts"},
  {key:"synModelUsers",spec:"@rc2ts/syn-model",entry:"host-syn-model.ts"},
  {key:"synItemUsers",spec:"@rc2ts/syn-items",entry:"host-syn-items.ts"},
  {key:"threadRuntimeUsers",spec:"@rc2ts/thread",entry:"host-thread.ts"},
  {key:"streamRuntimeUsers",spec:"@rc2ts/stream",entry:"stream.ts",parser:true},
  {key:"sessionRuntimeUsers",spec:"@rc2ts/session",entry:"session.ts"},
  {key:"printRuntimeUsers",spec:"@rc2ts/print",entry:"host-print.ts"},
  {key:"stdioRuntimeUsers",spec:"@rc2ts/stdio",entry:"host-stdio.ts"},
  {key:"atomicWordRuntimeUsers",spec:"@rc2ts/atomic-words",entry:"host-atomic-words.ts"},
  {key:"pathValueRuntimeUsers",spec:"@rc2ts/path-values",entry:"std-path-values.ts"},
  {key:"bugRuntimeUsers",spec:"@rc2ts/bug",entry:"host-bug.ts"},
  {key:"readerValueRuntimeUsers",spec:"@rc2ts/reader-values",entry:"std-reader-values.ts"},
  {key:"debugValueRuntimeUsers",spec:"@rc2ts/debug-values",entry:"std-debug-values.ts"},
  {key:"ioValueRuntimeUsers",spec:"@rc2ts/io-values",entry:"std-io-values.ts"},
  {key:"processValueRuntimeUsers",spec:"@rc2ts/process-values",entry:"std-process-values.ts"},
  {key:"cowValueRuntimeUsers",spec:"@rc2ts/cow-values",entry:"std-cow-values.ts"},
  {key:"utf8ValueRuntimeUsers",spec:"@rc2ts/utf8-values",entry:"std-utf8-values.ts"},
  {key:"hashRuntimeUsers",spec:"@rc2ts/hash",entry:"host-hash.ts"},
  {key:"stableHashRuntimeUsers",spec:"@rc2ts/hasher",entry:"host-stable-hash.ts"},
  {key:"toolchainRuntimeUsers",spec:"@rc2ts/toolchain",entry:"host-toolchain.ts"},
  {key:"relocationRuntimeUsers",spec:"@rc2ts/relocation",entry:"host-relocation.ts"},
  {key:"gimliRuntimeUsers",spec:"@rc2ts/gimli",entry:"host-gimli.ts"},
  {key:"dwarfRuntimeUsers",spec:"@rc2ts/dwarf",entry:"host-dwarf.ts"},
  {key:"lineRuntimeUsers",spec:"@rc2ts/debug-line",entry:"host-debug-lines.ts"},
  {key:"frameRuntimeUsers",spec:"@rc2ts/frame",entry:"host-frame.ts"},
  {key:"imageRuntimeUsers",spec:"@rc2ts/image",entry:"host-image.ts"},
  {key:"staticRuntimeUsers",spec:"@rc2ts/static",entry:"host-static.ts"},
  {key:"eventRuntimeUsers",spec:"@rc2ts/events",entry:"host-events.ts"},
  {key:"compiletestRuntimeUsers",spec:"@rc2ts/compiletest",entry:"host-compiletest.ts"},
  {key:"mangleRuntimeUsers",spec:"@rc2ts/mangle",entry:"host-mangle.ts"},
];
const fsSpecifier="@rc2ts/fs";
const syncSpecifier="@rc2ts/sync";
const atomicOrders=["Relaxed","Release","Acquire","AcqRel","SeqCst"];
const compatBindings = new Map([
  ["std::str::Chars","type Chars"],
  ["core::str::Chars","type Chars"],
  ["unicode_ident","unicode_ident"],
  ["unicode_properties","unicode_properties"],
  ["unicode_properties::UnicodeEmoji","UnicodeEmoji"],
  ["memchr","memchr"],
]);
const compatFunctions = new Set(["memchr::memchr","unicode_ident::is_xid_start","unicode_ident::is_xid_continue"]);

export { bootstrapUse } from "./use";

export function modulePath(target: string, dependency: string): string {
  const path = relative(dirname(resolve(target)), resolve(dependency)).replace(/\.ts$/, "");
  return path.startsWith("../") ? path : "./" + path;
}

export type ImportRecord={
  file:string;scope:string;path:string;status:string;detail:string;target?:string;
  namespace?:"macro"|"type"|"value";
  otherTarget?:{targetOS:string;arch:string;provider:string};
};
type AuditTrace={
  entries?:ReadonlySet<string>;
  binding:(entry:string,record:ImportRecord,use:Use,block:boolean)=>void;
};

type Crate = {
  lockScope?:number;
  binary?:boolean;
  name: string;
  entry: string;
  sourceRoot: string;
  edition: string;
  rustcPrivate?:boolean;
  noStd?:boolean;
  noCore?:boolean;
  explicitPrelude?:{scope:Scope;path:string[]};
  procMacro?:boolean;
  conditional?:Set<string>;
  target?: "unit"|"integration"|"standalone"|"fragments";
  fragments?:string[];
  cfg: Set<string>;
  macros: Map<string,SymbolDef>;
  implIndex?:{methods:Map<string,Scope[]>;factories:Scope[];traitScopes:Scope[];traits:Map<string,{scope:Scope;impl:NamedImpl}[]>};
  dependencies: Map<string,string>;
  external: Set<string>;
  imports: Map<string,string>;
  prelude: ReadonlySet<string>;
  sourceRules:(crate:Crate,path:string[],implicit?:boolean)=>{origin:string;rules:Rule[]}|undefined;
  macroSources: ReadonlyMap<string,Map<string,Rule[]>>;
};
// Child files are read lazily. Keep the macro_rules chain that was visible
// at their declaration without copying every rule into every child.
type TextualMacro = {name:string; rules:Rule[]; def?:SymbolDef; local?:boolean; previous?:TextualMacro};
type NamedImpl=NonNullable<ReturnType<typeof namedTraitImpl>>;
type Scope = Directives & {
  importGroups?:{uses:Use[];source:string}[];
  namedImpls?:NamedImpl[];
  blankets?:NonNullable<ReturnType<typeof blanketImpl>>[];
  constrained?:NonNullable<ReturnType<typeof constrainedBlanket>>[];
  textual?:TextualMacro;
  moduleMacros?:Map<string,TextualMacro>;
  macroUseModules?:Map<string,Scope>;
  macroUses?:Map<Use,SymbolDef>;
  unitImpls?:Map<string,Set<string>>;
  slotImpls?:NonNullable<ReturnType<typeof slotImpl>>[];
  symbolValues?:ReadonlyMap<string,string>;
  symbolBases?:ReadonlyMap<string,string>;
  inferred?: string;
  noPrelude?: boolean;
  noImplicitPrelude?: boolean;
  typePrelude?: "core" | false;
  macroImports?: {crate:string; only?:string[]}[];
  file: string;
  crate: Crate;
  parent?: Scope;
  inline: string[];
  dir: string;
  names: Map<string, SymbolDef>;
  children: Map<string, Scope>;
  locals: {use:Directives["uses"][number]; frames:Directives["uses"][]}[];
  rules: Map<string,Rule[]>;
  blockCalls?:{path:string[];args:string[];frames:Use[][];textual?:TextualMacro;depth:number}[];
  localMacros: Map<string,SymbolDef>;
  localTypes: WeakMap<Use[],Map<string,SymbolDef>>;
  localModules: {name:string;body:string[];frame:Directives["uses"];scope?:Scope;textual?:TextualMacro}[];
  inputs: Map<string,ProcInput>;
  calls: {path:string[]; args:string[]; impl?:string[]; flagSource?:string; textual?:TextualMacro}[];
  borrowedTargets?:Map<string,NonNullable<ReturnType<typeof borrowedTarget>>>;
  inherentPredicates?:NonNullable<ReturnType<typeof inherentPredicates>>[];
  inherentFunctions?:InherentFunctions;
  implReceivers?:Set<string>;
  expandedImpls?:Declaration[];
  factoryImpl?:ReturnType<typeof factoryModule>;
  derefs?:Map<string,{field:string;target:string;borrowed?:boolean}>;
  enumMatches?:Map<string,LiteralMatch[]>;
  enumResults?:{receiver:string;method:string;result:string}[];
  recordMethods?:RecordMethod[];
  builderActions?:ReturnType<typeof builderActions>;
  enumAccessors?:Map<string,string>;
  predicates?:{receiver:string;name:string;args:string[][]}[];
  indexMembers?:Map<string,Map<string,IndexConstant>>;
  emptyBits?:Set<string>;
  emptySets?:Map<string,string>;
  emptyConstructors?:Set<string>;
  constructors?:Map<string,CheckedConstructor>;
  recordMembers?:Map<string,Map<string,RecordConstant>>;
  qualified: Set<string>;
  references: Set<string>;
};
type SymbolDef = {
  owner: Scope;
  name: string;
  vis: Visibility;
  kind: string;
  module?: Scope;
  companionMacro?:SymbolDef;
  companionValue?:SymbolDef;
  sharedName?:boolean;
  macroRules?:Rule[];
  deriveRules?:Rule[];
  expressionRules?:Rule[];
  invocationOnlyRules?:Rule[];
  boundRules?:Rule[];
  mutableInput?:{arg:string;path:string[]};
  builtinMacro?:boolean;
  applied?:ReturnType<typeof appliedAlias>;
  receiverPath?:string[];
  aliasHeader?:string;
  fixedAlias?:boolean;
  slots?:Set<string>;
  genericTuple?:ReturnType<typeof genericTuple>;
  associatedBody?:string[];
  defaultTraitArgs?:boolean;
  autoTrait?:boolean;
  dynamicBounds?:string[];
  unitStruct?:boolean;
  initializerBody?:string[];
  fieldVisibility?:Map<string,Visibility>;
  setField?:string;
  plainBounds?:string[];
  boundedTrait?:string[];
  compositeAlias?:{region:string;body:string[]};
  firstParent?:string;
  traitAlias?:{region:string;members:string[]};
  resultTrait?:{region:string;parent?:string;body:string[]};
  traitValues?:Map<string,"fn"|"const">;
  associatedBounds?:Map<string,string[][]>;
  sizedAssociated?:Set<string>;
  supertraitPaths?:string[][];
  localMethods?:InherentFunctions;
  localImpls?:{frame:Use[];items:NamedImpl[]};
  providedValues?:Set<string>;
  traitDeclaration?:string;
  traitHeader?:{parent?:string;region?:string;body:string[]};
  variants?: string[];
  recordVariants?: Set<string>;
  // Tuple variant → direct type parameter index, or -1 for other payloads.
  variantParameter?:Map<string,number>;
  variantArity?:Map<string,number>;
  unitOnly?:boolean;
  deriveDefault?:boolean;
  derivePaths?:string[][];
  deriveDebug?:boolean;
  deriveCopy?:boolean;
  dispatch?:EnumDispatch & {source:string};
  integer?:IntegerLiteral;
  tupleScalar?:string;
  flagStorage?:string;
  tupleInteger?:{type:string;literal:string};
  stringSource?:string;
  neverType?:boolean;
  charSymbol?:{fn:string;char:string};
  charConstructor?:string;
  symbolRanges?:SymbolRange[];
  indexConstant?:{type:string;member:string};
  enumBody?:string[];
  langAttrs?:string[];
  payloadRegions?:string[];
  choice?:ReturnType<typeof genericChoice>;
  expandedEnum?:string[];
  expandedDeclaration?:Declaration;
  expandedRecord?:Declaration;
  configuredExpansion?:string[];
  expandedPartialEq?:boolean;
  cowAlias?:string;
  sliceElement?:"char"|"str";
  stringFields?:Map<string,string>;
  layout?:EnumLayout;
  enumMethods?:boolean;
  hasConstructor?:boolean;
  parameters?:string[];
  explicitParameters?:string[];
  defaults?:Map<string,string>;
  appliedDefaults?:Map<string,AppliedDefault>;
  namedStruct?:boolean;
  braced?:boolean;
  restrictedConstructor?:boolean;
  flags?:FlagInvocation;
  integerPattern?:string[];
  regionAlias?:ReturnType<typeof regionAlias>;
  genericHeader?:string;
  pairedRecord?:ReturnType<typeof pairedRecord>;
  valueFields?:Map<string,string>;
  directFields?:Map<string,string|null>;
  scalarRecord?:ReturnType<typeof scalarRecord>;
  lifetimes?:number;
  recordRegions?:string[];
  guarded?:GuardedCall;
  innerHeader?:string;
  borrowedTargetField?:{field:string;target:string};
  vectors?:Map<string,string[]>;
  publicNames?:Map<string,string[]|null>;
  genericFields?:Map<string,{type:string;optional:boolean}>;
  scalarFields?:Map<string,string>;
  borrowedFields?:Map<string,NonNullable<ReturnType<typeof borrowedField>>>;
  external?: string[];
  derive?:boolean;
  deriveHelpers?:string[];
  deriveHandler?:string[];
  deriveInput?:{paths:string[][];tokens:string[]} & NonNullable<ReturnType<typeof deriveShape>>;
  proc?: {attribute:boolean; delegate:ReturnType<typeof forwarded>};
  inferred?: string;
  callback?: string[];
  callbackArgs?: string[];
  foreign?: boolean;
  foreignItem?:{header:string[];item:string[]};
  intrinsic?:string[];
  foreignType?: boolean;
  generated?: string;
  generatedFile?: string;
  published?: {detail:string;shared:boolean};
  expansion?: {origin:string; tokens:string[]};
};
type BlockSources={direct?:Resolved;prefix?:Resolved};
type Resolved = { variant?:string; route?:string; def: SymbolDef; via: Scope; name: string; vis: Visibility; blockSelf?:boolean };

// A renamed enum variant still identifies one particular constructor.
// Module references can be rebuilt on demand, but keep the same scope.
function sameBinding(a:Resolved,b:Resolved) {
  if (a.def.module) return a.def.module===b.def.module;
  return a.def===b.def && a.variant===b.variant;
}

// rustc_resolve::build_extern_prelude adds core and std as flags.
// Other sysroot crates still need an explicit dependency or extern crate.
function externAvailable(crate:Crate,name:string) {
  return crate.external.has(name) ||
    (!crate.noCore && (name==="core" || (name==="std" && !crate.noStd))) ||
    (name==="proc_macro" && crate.procMacro===true);
}

function recordFlags(scope:Scope,path:string[],args:string[],source:string) {
  const id=flagName(args),def=id && scope.names.get(id);
  if (def && def.kind==="struct" && def.vis==="pub") def.flags={path,args,source};
}

function indexImpl(scope:Scope,tokens:string[],start:number,end:number,expanded=false) {
  // The callable index deliberately excludes some impls (for example a
  // repeated parameter in Pair<T,T>). Keep only their nominal paths for
  // consumers that check the full receiver and bounds independently.
  const open=tokens.indexOf("{",start);
  const receiver=open>=0&&open<end&&selfType(tokens.slice(start,open));
  if(receiver&&!scope.implReceivers?.has(receiver.join("::"))){
    (scope.implReceivers??=new Set()).add(receiver.join("::"));
    scope.crate.implIndex=undefined;
  }
  // A macro may add impls after the first lookup in this crate.
  const impl=namedTraitImpl(tokens,start);
  if (impl) {
    (scope.namedImpls ??= []).push(impl);
    scope.crate.implIndex=undefined;
  }
  if (!impl) {
    const blanket=blanketImpl(tokens,start);
    if (blanket) {
      (scope.blankets ??= []).push(blanket);
      scope.crate.implIndex=undefined;
    } else {
      const constrained=constrainedBlanket(tokens,start);
      if (constrained) {
        (scope.constrained ??= []).push(constrained);
        scope.crate.implIndex=undefined;
      }
    }
  }
  const count=scope.inherentFunctions?.size ?? 0;
  scope.inherentFunctions=indexInherentFunctions(tokens,start,end,scope.inherentFunctions);
  // Keep configured, expanded inherent impls alongside the name index.
  // The original module text only contains the macro invocation.
  if(expanded&&!impl&&tokens[start+2]==="{")
    (scope.expandedImpls??=[]).push(declaration(tokens.slice(start,end)));
  if ((scope.inherentFunctions?.size ?? 0)>count) scope.crate.implIndex=undefined;
}

// Read module-level declarations only. Never treat a use inside a function,
// a string, or a comment as part of the enclosing module.
// Splicing include! keeps the surrounding namespace, but a mod declaration
// uses the directory of the file in which its tokens were written.
const includedModules=new WeakMap<string[],Map<number,string>>();
// The declarations remain owned by the enclosing scope. Separately
// retain the text origin for links between translated include! inputs.
const includedOrigins=new WeakMap<SymbolDef,string>();

// Retain arguments for item templates containing imports, qualified members or bindings.
// Rules are keyed by identity so a shadowing definition cannot claim a call.
type ItemReplay={scope:Scope;textual?:TextualMacro;args:string[];tokens:string[];origin:string;depth:number};
const itemReplays=new WeakMap<Rule[],ItemReplay[]>();
// Direct textual macros have no callback expansion object. Keep the
// original tokens keyed by the exact discovered module body.
const inlineOrigins=new WeakMap<string[],string[]>();
function macroInvocationPath(tokens:string[],start:number,last:number) {
  const path=tokens.slice(start,last+1).filter(t=>t!=="::").map(identifierName);
  if (tokens[start]==="::") path.unshift("");
  return path;
}
function hasAbsolutePath(t:string[]) {
  return t.some((v,i)=>v==="::" && leadingSeparator(t,i));
}
function replayableItem({expansion:t}:Rule) {
  // A candidate receiver can also appear before its where clause. This
  // filter retains tokens only. Resolution still checks the actual binder.
  const parameters=new Set<string>();
  for (let k=1;k<t.length;k++)
    if (["<",","].includes(t[k-1]) && [":",">",","].includes(t[k+1])) parameters.add(t[k]);
  return t.some((v,i)=>{
    if (v==="::" && (leadingSeparator(t,i) || parameters.has(t[i-1]))) return true;
    if (v==="use" || v==="extern" && t[i+1]==="crate") return true;
    if (v===">" && t[i+1]==="::") return t.includes("as");
    if (v!=="=" && v!==":") return false;
    return ["<",","].includes(t[i-2]) || t[i-2]==="$" && ["<",",","("].includes(t[i-3]);
  });
}
const replayableRules=new WeakMap<Rule[],boolean>();
function recordItemReplay(rules:Rule[],entry:ItemReplay) {
  if (!replayableRules.has(rules)) replayableRules.set(rules,rules.some(replayableItem));
  if (!replayableRules.get(rules)) return;
  const entries=itemReplays.get(rules) ?? [];
  entries.push(entry);
  itemReplays.set(rules,entries);
}
// Store the nominal declaration for impls, with separate value and macro
// slots. A braced struct leaves the value slot free for a constant or fn.
function registerDeclaration(scope:Scope,def:SymbolDef,earlier?:SymbolDef) {
  const {name,kind}=def;
  if (!earlier) { scope.names.set(name,def); return; }
  earlier.sharedName=def.sharedName=true;
  if (kind==="macro") {
    if (earlier.companionMacro) throw new SyntaxError("重複宣告 "+name);
    earlier.companionMacro=def;
    return;
  }
  if (earlier.kind==="macro") def.companionMacro=earlier;
  else {
    const valueKinds=["fn","const","static"];
    const isValue=valueKinds.includes(kind);
    if (isValue!==valueKinds.includes(earlier.kind)) {
      const type=isValue ? earlier : def;
      if (type.companionValue || type.kind==="struct" && !type.braced)
        throw new SyntaxError("重複宣告 "+name);
      type.companionValue=isValue ? def : earlier;
      type.companionMacro=earlier.companionMacro;
      scope.names.set(name,type);
      return;
    }
    if (kind==="const") return;
  }
  scope.names.set(name,def);
}

function scan(scope: Scope, tokens: string[], child: (scope:Scope,name:string,innerOnly?:boolean)=>Scope|undefined, depth = 0, foreignHeader?:string[]) {
  if (depth > 128) throw new SyntaxError("巨集展開過深");
  const foreign=foreignHeader!==undefined;
  let attributesFrom=-1;

  let exported = false, macroUse = false;
  let defaultAt=-1,debugAt=-1,copyAt=-1,builtinAt=-1;
  let derivesAt=-1,derivePaths:string[][]=[],deriveAttrs:string[]=[];
  let macroList:string[]|undefined;
  let procMacro: string | undefined;
  let deriveHelpers:string[]|undefined;
  let attribute = false;
  function capture(start:number, end:number, attr:boolean) {
    const path = tokens.slice(start,attr ? end : end-1).filter(t=>t!=="::").map(identifierName);
    const args = tokens.slice(end+1,groupEnd(tokens,end)-1);
    const input = procInput(path,attr,args);
    if (!input) return;
    if (attr && input.kind==="trait") {
      const next=groupEnd(tokens,end)+1;
      if (tokens[next]==="impl") scope.calls.push({path,args,impl:tokens.slice(next,itemEnd(tokens,next))});
    }
    scope.inputs.set(input.name,input);
    for (const name of input.constants) scope.inputs.set(name,input);
  }
  const close = (i: number, _end: string) => groupEnd(tokens, i);
  for (let i=0; i<tokens.length;) {
    if (tokens[i] === "#" && tokens[i+1] === "!" && tokens[i+2] === "[") {
      if (!scope.parent && tokens[i+3]==="feature" && tokens.slice(i+4,groupEnd(tokens,i+2)).includes("rustc_private")) scope.crate.rustcPrivate=true;
      if (!scope.parent && tokens[i+3]==="no_std") scope.crate.noStd=true;
      if (!scope.parent && tokens[i+3]==="no_core") scope.crate.noCore=true;
      if (tokens[i+3]==="no_implicit_prelude") scope.noImplicitPrelude=true;
      if (["no_std","no_implicit_prelude","no_core"].includes(tokens[i+3])) scope.noPrelude=true;
      if (tokens[i+3]==="no_std" && scope.typePrelude!==false) scope.typePrelude="core";
      if (["no_implicit_prelude","no_core"].includes(tokens[i+3])) scope.typePrelude=false;
      i = groupEnd(tokens,i+2);
      continue;
    }
    if (tokens[i] === "#" && tokens[i+1] === "[" && tokens[i+2] !== "path") {
      const after=groupEnd(tokens,i+1);
      const derived=(name:string)=>["derive","derive_const"].includes(tokens[i+2]) &&
        tokens.slice(i+4,after-2).some((id,j)=>id===name && ["(",","].includes(tokens[i+3+j]) && [")",","].includes(tokens[i+5+j]));
      if (derivesAt!==i) { attributesFrom=i; derivePaths=[]; deriveAttrs=[]; }
      if (!["derive","derive_const"].includes(tokens[i+2])) deriveAttrs.push(...tokens.slice(i,after));
      if (["derive","derive_const"].includes(tokens[i+2]) && tokens[i+3]==="(") {
        let start=i+4;
        for (let j=start;j<after-1;j++) {
          if (![",",")"].includes(tokens[j])) continue;
          const path=tokens.slice(start,j);
          if (path[0]==="::") path.unshift("");
          if (path.length%2 && path.every((id,k)=>k%2 ? id==="::" : (!k && id==="") || /^\w+$/.test(id)))
            derivePaths.push(path.filter((_,k)=>k%2===0));
          start=j+1;
        }
      }
      derivesAt=after;
      if (builtinAt===i || tokens[i+2]==="rustc_builtin_macro") builtinAt=after;
      if (defaultAt===i || derived("Default")) defaultAt=after;
      if (copyAt===i || derived("Copy")) copyAt=after;
      if (debugAt===i || derived("Debug")) debugAt=after;
      // #[prelude_import] supplies implicit fallback names. It is not
      // a normal glob and must not shadow an explicit module or crate.
      if (tokens[i+2]==="prelude_import") {
        let start=after;
        while (tokens[start]==="#" && tokens[start+1]==="[") start=groupEnd(tokens,start+1);
        if (tokens[visibility(tokens,start).end]==="use") {
          const directive:Directives={uses:[],modules:[]};
          const next=readDirective(tokens,start,directive);
          const [use]=directive.uses;
          if (use?.glob && directive.uses.length===1) {
            scope.crate.explicitPrelude={scope,path:use.path};
            i=next;
            continue;
          }
        }
      }
      if (tokens[i+2] === "macro_use") {
        macroUse = true;
        macroList=tokens[i+3]==="(" ? tokens.slice(i+4,groupEnd(tokens,i+3)-1).filter(t=>t!==",") : undefined;
      }
      if (tokens[i+2] === "macro_export") exported = true;
      if (tokens[i+2] === "proc_macro_derive") {
        procMacro=tokens[i+4];
        deriveHelpers=undefined;
        // Read only the attributes(...) list belonging to this derive.
        // The macro can itself have been emitted by macro_rules!.
        if (tokens[i+5]==="," && tokens[i+6]==="attributes" && tokens[i+7]==="(") {
          const names=tokens.slice(i+8,groupEnd(tokens,i+7)-1);
          if (names.every((t,j)=>j%2===0 ? /^[\p{ID_Start}_][\p{ID_Continue}]*$/u.test(t) : t===","))
            deriveHelpers=names.filter((_,j)=>j%2===0);
        }
      }
      if (["proc_macro","proc_macro_attribute"].includes(tokens[i+2])) {
        procMacro = "";
        attribute = tokens[i+2] === "proc_macro_attribute";
      }
      let args = i+3;
      while (tokens[args] === "::") args+=2;
      if (tokens[args] === "(" && tokens[i+2] !== "proc_macro_derive") capture(i+2,args,true);
      i = close(i+1, "]");
      continue;
    }
    const count = scope.modules.length;
    const previousUses=scope.uses.length;
    const next = readDirective(tokens, i, scope);
    if (next !== i) {
      if(!depth&&!foreign&&tokens[i]==="use"&&scope.uses.length>previousUses+1){
        (scope.importGroups??=[]).push({uses:scope.uses.slice(previousUses),source:tokens.slice(i,next).join(" ")});
      }
      // A path alias keeps the macro that was in scope at the use item,
      // even when a later macro_rules has the same name.
      for (let j=previousUses;j<scope.uses.length;j++) {
        const u=scope.uses[j];
        // Deferred cross-crate expansions can add extern aliases after
        // scopeFor has returned. Anonymous imports only retain the edge.
        if (u.extern && !scope.parent && u.local!=="_") scope.crate.imports.set(u.local,u.path.at(-1)!);
        if (u.path.length!==1 || u.selfImport || u.glob || u.extern) continue;
        const macro=scope.localMacros.get(u.path[0]);
        if (macro) (scope.macroUses??=new Map()).set(u,macro);
      }
      if (macroUse && tokens[visibility(tokens,i).end]==="extern") {
        const imported=scope.uses.at(-1);
        if (!scope.parent && imported?.extern && imported.path[0]!=="crate")
          (scope.macroImports??=[]).unshift({crate:imported.path.at(-1)!,only:macroList});
      }
      if (scope.modules.length > count) {
        const decl=scope.modules[count],module=decl.name;
        const origins=includedModules.get(tokens);
        if (origins) {
          const origin=origins.get(tokens.indexOf("mod",i));
          if (origin) decl.includeDir=dirname(origin);
          if (decl.body) {
            // A nested inline module normally inherits its parent's stem.
            // Only another include! inside it can override that base.
            const start=next-1-decl.body.length;
            const nested=new Map<number,string>();
            for (const [at,file] of origins)
              if (at>=start && at<next-1 && file!==origin) nested.set(at-start,file);
            if (nested.size) includedModules.set(decl.body,nested);
          }
        }
        if (scope.textual) (scope.moduleMacros??=new Map()).set(module,scope.textual);
        const sub = child(scope,module,!macroUse);
        if (!sub) {
          // An exported macro in an inline module is visible at the crate
          // root even when its parent does not opt into textual macro_use.
          if (scope.modules[count].body?.includes("macro_export")) child(scope,module);
          macroUse=false; i=next; continue;
        }
        (scope.macroUseModules??=new Map()).set(module,sub);
        scope.textual=sub.textual;
        for (const [name,def] of sub.localMacros) {
          scope.localMacros.set(name,def);
          const rules=sub.rules.get(name);
          if (rules) scope.rules.set(name,rules);
          else scope.rules.delete(name);
        }
      }
      macroUse = false;
      i = next;
      continue;
    }
    macroUse = false;
    const access = visibility(tokens,i);
    const vis = access.scope;
    let end = access.end;
    // impl(self) restricts who can implement a trait, not who can import it.
    if (tokens[end]==="impl" && tokens[end+1]==="(") {
      const after=groupEnd(tokens,end+1);
      let j=after;
      while (["unsafe","const"].includes(tokens[j])) j++;
      if (tokens[j]==="trait") end=after;
    }
    while (["unsafe","async","default","auto"].includes(tokens[end]) || (tokens[end] === "const" && ["fn","impl","unsafe","trait","extern"].includes(tokens[end+1]))) end++;
    // Foreign blocks introduce items in this module. An extern function
    // with a Rust body, in contrast, is a normal item with an ABI modifier.
    if (tokens[end]==="extern") {
      end++;
      if (tokens[end]?.startsWith('"')) end++;
      if (tokens[end]==="{") {
        // The enclosing ABI and link attributes are part of the declaration
        // even when the function is reached through a renamed glob import.
        const header=tokens.slice(derivesAt===i?attributesFrom:i,end);
        i=groupEnd(tokens,end);
        scan(scope,tokens.slice(end+1,i-1),child,depth+1,header);
        continue;
      }
    }
    if (foreign && tokens[end]==="safe") end++;
    const kind = tokens[end], name = identifierName(tokens[end+(kind==="static" && tokens[end+1]==="mut" ? 2 : 1)]);
    if (["fn","struct","enum","type","const","trait","static","union","macro"].includes(kind) && pathIdentifier(name)) {
      if (kind === "fn" && procMacro !== undefined) {
        const id = procMacro || name;
        i = itemEnd(tokens,end);
        const proc = procMacro === "" ? {attribute,delegate:forwarded(tokens.slice(end,i))} : undefined;
        scope.crate.macros.set(id,{owner:scope,kind:"macro",vis:"pub",name:id,proc,derive:procMacro!=="",deriveHelpers,
          deriveHandler:procMacro ? deriveHandler(tokens.slice(end,i)) : undefined});
        procMacro = undefined;
        deriveHelpers=undefined;
        continue;
      }
      const earlier = scope.names.get(name);
      if (earlier?.kind === kind) throw new SyntaxError("重複宣告 " + name);
      const def: SymbolDef = {owner: scope, name, vis, kind, foreign};
      // Local macro_rules invocations have already been configured in
      // their calling module. Reuse this token array for lazy signatures.
      if(depth&&!foreign&&["struct","union","enum","type","trait","fn"].includes(kind))
        def.configuredExpansion=tokens;
      const origin=includedModules.get(tokens)?.get(end);
      if(origin&&!foreign&&!depth)includedOrigins.set(def,origin);
      if(foreignHeader&&kind==="fn")
        def.foreignItem={header:foreignHeader,item:tokens.slice(derivesAt===i?attributesFrom:i,itemEnd(tokens,end))};
      if(!foreign&&kind==="fn"&&derivesAt===i&&deriveAttrs.includes("rustc_intrinsic"))
        def.intrinsic=tokens.slice(attributesFrom,itemEnd(tokens,end));
      if (kind==="macro" && builtinAt===i) def.builtinMacro=true;
      if ((kind==="struct" || kind==="enum") && derivesAt===i && derivePaths.length && !foreign) {
        if (kind==="struct") def.derivePaths=derivePaths;
        const shape=deriveShape(tokens,end,scope.crate.cfg);
        if (shape) def.deriveInput={paths:derivePaths,tokens:deriveAttrs.concat(tokens.slice(i,itemEnd(tokens,end))),...shape};
      }
      if (foreign && kind==="type" && tokens[end+2]===";") def.foreignType=true;
      if (kind==="struct" && !foreign && tokens[itemEnd(tokens,end)-1]==="}") def.braced=true;
      if (kind==="struct" && vis==="pub" && !def.braced && !foreign && restrictedTupleConstructor(tokens,end+2))
        def.restrictedConstructor=true;
      registerDeclaration(scope,def,earlier);
      if (kind==="fn" && !depth && !foreign && tokens[end+2]==="(" && tokens[end+5]==="&" &&
          tokens[end+6]==="mut" && tokens[end-1]!=="unsafe" && tokens[end-1]!=="async") {
        const close=groupEnd(tokens,end+2);
        const input=tokens.slice(end+7,close-1).join(" ");
        if (tokens[end+4]===":" && tokens[close]==="{" && /^\w+(?: :: \w+)*$/.test(input))
          def.mutableInput={arg:tokens[end+3],path:input.split(" :: ")};
      }
      if (kind==="fn" && !depth && !foreign && tokens[end+2]==="<" && tokens[end+3]==="'" &&
          tokens[end+5]===">" && tokens[end+6]==="(") {
        if (vis==="pub") def.guarded=guardedCall(tokens,end);
        if (!vis) {
          const close=groupEnd(tokens,end+6);
          if (tokens[close]==="->" && tokens[close+2]==="{") def.innerHeader=tokens.slice(end,close+2).join(" ");
        }
      }
      if (kind==="fn" && !depth && !foreign && (vis==="crate" || vis==="pub") && tokens[end+2]==="(" &&
          tokens[end+4]===":" && tokens[groupEnd(tokens,end+2)+3]==="match") {
        const dispatch=enumDispatch(tokens,end);
        if (dispatch) def.dispatch={...dispatch,source:tokens.slice(i,dispatch.end).join(" ")};
      }
      if (kind==="type" && !foreign) def.receiverPath=aliasReceiver(tokens,end+2);
      if (kind==="type" && vis==="pub" && !foreign && !depth && tokens[end+2]==="=" && tokens[end+3]==="dyn")
        def.dynamicBounds=tokens.slice(end+4,itemEnd(tokens,end)-1);
      if (kind==="struct" && !depth && !foreign && tokens[end+2]===";") def.unitStruct=true;
      if (kind==="type" && !foreign && !depth && tokens.slice(end+2,end+5).join(" ")==="= ! ;") def.neverType=true;
      if ((kind==="const" || kind==="static") && (vis==="pub" || vis==="crate") && !foreign && !depth) {
        const last=stringItemEnd(tokens,end);
        if (last) def.stringSource=tokens.slice(i,last).join(" ");
      }
      if (kind==="const" && vis==="pub" && !foreign && depth===0) def.integer=integerLiteral(tokens,end+2);
      // Retain the scalar and constructor separately. Both may be generated
      // by a dependency's macro, so verify their identities at the use site.
      if (!foreign && vis==="pub" && kind==="struct" && tokens[end+2]==="(" && tokens[end+3]==="pub" &&
          /^u(8|16|32|64)$/.test(tokens[end+4]) && tokens[end+5]===")" && tokens[end+6]===";")
        def.tupleScalar=tokens[end+4];
      if (!foreign&&!depth&&vis==="pub"&&kind==="struct"&&tokens[end+2]==="("&&
          tokens[end+4]===")"&&tokens[end+5]===";"&&/^u(8|16|32)$/.test(tokens[end+3]))
        def.flagStorage=tokens[end+3];
      if (!foreign && vis==="pub" && kind==="const" && tokens[end+2]===":" && tokens[end+4]==="=" &&
          tokens[end+3]===tokens[end+5] && tokens[end+6]==="(" && tokens[end+8]===")" && tokens[end+9]===";")
        def.tupleInteger={type:tokens[end+3],literal:tokens[end+7]};
      if (!foreign && !depth && vis==="pub" && kind==="fn" && tokens[end-1]==="const" && tokens[end+5]==="char")
        def.symbolRanges=symbolRanges(tokens,end);
      if (!foreign && !depth && vis==="pub" && kind==="fn" && tokens[end+5]==="char"&&tokens[end+8]==="Symbol")
        def.charConstructor=characterConstructor(tokens,end);
      if (!foreign && !depth && vis==="pub" && kind==="const" && tokens[end+3]==="Symbol" &&
          /^'[a-zA-Z0-9]'$/.test(tokens[end+7]) && tokens.slice(end+2,end+14).join(" ")===
            ": Symbol = "+tokens[end+5]+" ( "+tokens[end+7]+" ) . unwrap ( ) ;")
        def.charSymbol={fn:tokens[end+5],char:tokens[end+7][1]};
      if (kind==="const" && vis==="pub" && !foreign && !depth && tokens[end+2]===":" &&
          tokens[end+4]==="=" && tokens[end+3]===tokens[end+5] && tokens[end+6]==="::" &&
          ["MAX","ZERO"].includes(tokens[end+7]) && tokens[end+8]===";")
        def.indexConstant={type:tokens[end+3],member:tokens[end+7]};
      if (kind==="const" && !foreign && tokens[end+2]===":") def.sliceElement=constSliceElement(tokens,end+3);
      if (["enum","type","struct","trait"].includes(kind)) {
        let params=typeParameters(tokens,end+2);
        def.parameters=params?.names;
        if (kind==="trait" && !params) {
          const defaults=new Map<string,string>();
          const args=typeParameters(tokens,end+2,defaults);
          def.defaultTraitArgs=!!args && !args.lifetimes && args.names.every(id=>defaults.has(id));
        }
        if ((kind==="struct" || kind==="enum") && !params && !foreign && !depth) {
          const defaults=new Map<string,string>();
          const applied=new Map<string,AppliedDefault>();
          params=typeParameters(tokens,end+2,defaults,applied);
          if (applied.size) def.appliedDefaults=applied;
          def.explicitParameters=params?.names;
          if (defaults.size) def.defaults=defaults;
        }
        if (params?.lifetimes) {
          def.lifetimes=params.lifetimes;
          if (kind==="struct" && def.parameters) def.recordRegions=params.regions;
          if (kind==="enum" && def.parameters) def.payloadRegions=params.regions;
          if (kind==="type" && params.regions)
            def.aliasHeader="export type "+name+"<"+[...params.regions.map(r=>"$"+r),...params.names].join(", ")+"> = ";
        }
      }
      if(!depth&&!foreign&&kind==="type"&&tokens[end+2]==="=")def.fixedAlias=true;
      const lifetimeOnly=tokens[end+2]==="<" && tokens[end+3]==="'" &&
        /^[A-Za-z_]\w*$/.test(tokens[end+4]) && tokens[end+5]===">";
      const open=end+(lifetimeOnly ? 6 : 2);
      if (!depth && !foreign && vis==="pub") {
        if (kind==="type" && lifetimeOnly) {
          def.regionAlias=regionAlias(tokens,open);
          def.applied=appliedAlias(tokens,open);
        }
        if (kind==="struct" && def.parameters?.length) {
          if (def.parameters.length===1 && tokens[end+12]==="FxHashSet") {
            const field=/^< (\w+) : Eq \+ Hash > \{ (\w+) : FxHashSet < \1 > , \}$/.exec(tokens.slice(end+2,end+18).join(" "));
            if (field) def.setField=field[2];
          }
          const header=genericHeader(tokens,end+2);
          def.genericHeader=header?.args;
          if (def.lifetimes===1) def.pairedRecord=pairedRecord(tokens,end+2);
          if (header && tokens[header.next]==="{") {
            const stop=groupEnd(tokens,header.next)-1;
            for (let j=header.next+1;j<stop;j++) {
              if (["(","[","{"].includes(tokens[j])) { j=groupEnd(tokens,j)-1; continue; }
              if (tokens[j+1]!==":" || !/^[a-zA-Z_]\w*$/.test(tokens[j])) continue;
              if (tokens[j-1]==="pub" && def.lifetimes===1 && def.parameters.length===1 &&
                  tokens.slice(j+3,j+6).join(" ")==="< "+def.parameters[0]+" >" && [",","}"].includes(tokens[j+6]))
                (def.valueFields ??= new Map()).set(tokens[j],tokens[j+2]);
              // Private and complex fields still hide a same-named target field.
              const simple=tokens[j-1]==="pub" && [",","}"].includes(tokens[j+3]);
              (def.directFields ??= new Map()).set(tokens[j],simple ? tokens[j+2] : null);
            }
          }
        }
      }
      if (kind==="trait" && !foreign) {
        const provided=new Set<string>();
        def.supertraitPaths=supertraitPaths(tokens,end);
        const associated=new Map<string,string[][]>();
        const sized=new Set<string>();
        def.traitValues=traitValues(tokens,end,undefined,provided,associated,sized);
        if (sized.size) def.sizedAssociated=sized;
        if (associated.size) def.associatedBounds=associated;
        if (provided.size) def.providedValues=provided;
      }
      if (kind==="trait" && vis==="pub" && !foreign && !depth) {
        if (tokens[end-1]==="auto") def.autoTrait=true;
        def.slots=traitSlots(tokens,end+2);
        if (!lifetimeOnly && tokens[open]==="=") {
          const parts=tokens.slice(open+1,itemEnd(tokens,end)-1).join(" ").split(" + ");
          if (parts.every(path=>/^\w+( :: \w+)*$/.test(path)))
            def.plainBounds=parts.map(path=>path.replaceAll(" :: ","."));
        }
        if (lifetimeOnly && tokens[open]==="=") {
          const region=tokens[end+4],members:string[]=[];
          let j=open+1;
          while (/^[A-Za-z_]\w*$/.test(tokens[j]) && !members.includes(tokens[j]) &&
                 tokens.slice(j+1,j+5).join(" ")==="< ' "+region+" >") {
            members.push(tokens[j]);
            j+=5;
            if (tokens[j]!=="+") break;
            j++;
          }
          if (members.length && tokens[j]===";") def.traitAlias={region,members};
          else if (tokens[open+2]==="<" && tokens[open+3]==="'" && tokens[open+4]===region && tokens[open+5]===",")
            def.compositeAlias={region,body:tokens.slice(open+1,itemEnd(tokens,end)-1)};
        }
        const parent=tokens[open]===":" ? tokens[open+1] : undefined;
        if (parent && def.parameters?.length===0 && (def.lifetimes ?? 0)<=1) {
          const declaration=tokens.slice(end,itemEnd(tokens,end));
          const brace=declaration.indexOf("{");
          if (brace>=0 && brace===declaration.lastIndexOf("{")) def.boundedTrait=declaration;
        }
        if (parent && tokens[open+2]==="+") def.firstParent=parent;
        if (parent && lifetimeOnly) {
          const region=tokens[end+4],stop=itemEnd(tokens,end);
          let start=open+2;
          while (start<stop && tokens[start]!=="{") start++;
          const direct=tokens.slice(open+2,start).join(" ")==="< ' "+region+" >";
          if (start<stop && (direct || tokens[start+1]==="type"))
            def.resultTrait={region,parent:direct ? parent : undefined,body:tokens.slice(start+1,groupEnd(tokens,start)-1)};
        }
        const brace=parent ? open+2 : open;
        if (tokens[brace]==="{") {
          const body=tokens.slice(brace+1,groupEnd(tokens,brace)-1);
          def.traitHeader={parent,region:lifetimeOnly ? tokens[end+4] : undefined,body};
          if (brace===end+2 && body[0]==="type") def.associatedBody=body;
        }
      }
      if (kind==="struct" && vis==="pub" && !foreign && !depth && def.parameters?.length===1 &&
          tokens.slice(end+2,end+6).join(" ")==="< "+def.parameters[0]+" > {") {
        const stop=groupEnd(tokens,end+5)-1;
        for (let j=end+6;j<stop;j++) {
          if (["(","[","{"].includes(tokens[j])) { j=groupEnd(tokens,j)-1; continue; }
          if (tokens[j]!=="pub" || tokens[j+2]!==":" || !/^[a-zA-Z_]\w*$/.test(tokens[j+1])) continue;
          const optional=tokens[j+3]==="Option" && tokens[j+4]==="<" && tokens[j+6]===">";
          const type=tokens[j+(optional ? 5 : 3)];
          if (/^[a-zA-Z_]\w*$/.test(type) && [",","}"].includes(tokens[j+(optional ? 7 : 4)]))
            (def.genericFields ??= new Map()).set(tokens[j+1],{type,optional});
        }
      }
      if (kind==="struct" && !foreign && tokens[open]==="{") {
        // Track access separately from the subset of types that can be
        // projected into declarations. A complete provider still has to
        // respect the original field's defining scope.
        for(let j=open+1;j<tokens.length&&tokens[j]!=="}";j++){
          if(["(","[","{"].includes(tokens[j])){j=groupEnd(tokens,j)-1;continue;}
          const access=visibility(tokens,j);
          if(tokens[access.end+1]!==":"||!identifierToken(tokens[access.end]))continue;
          (def.fieldVisibility??=new Map()).set(identifierName(tokens[access.end]),access.scope);
          j=access.end+1;
        }
      }
      if (kind==="struct" && vis==="pub" && !foreign && tokens[open]==="{") {
        const stop=groupEnd(tokens,open)-1;
        // A macro-defined struct can supply generic fields. Retain the matched
        // declaration separately, never as source text for similarity.
        if(depth>0)def.expandedRecord=declaration(tokens.slice(i,stop+1));
        if (!depth) {
          def.namedStruct=true;
          if (def.parameters?.length===0 && !def.lifetimes) {
            def.deriveDefault=defaultAt===i;
            def.initializerBody=tokens.slice(open+1,stop);
          }
          def.scalarRecord=scalarRecord(tokens,end,stop);
          // An exhaustive shorthand pattern cannot skip private fields.
          const record=tokens.slice(open+1,stop).join(" ");
          if (lifetimeOnly) {
            const field=/^(\w+) : & ' (\w+) (\w+) < ' \2 >(?: ,)?$/.exec(record);
            if (field && field[2]===tokens[end+4]) def.borrowedTargetField={field:field[1],target:field[3]};
          }
          if (!def.lifetimes && def.parameters?.length===0 && /^(pub \w+ : u128 , )*pub \w+ : u128( ,)?$/.test(record))
            def.integerPattern=Array.from(record.matchAll(/pub (\w+) :/g),m=>m[1]);
        }
        for (let j=open+1;j<stop;j++) {
          if (["(","[","{"].includes(tokens[j])) { j=groupEnd(tokens,j)-1; continue; }
          if (tokens[j]!=="pub" || tokens[j+2]!==":" || !/^[A-Za-z_]\w*$/.test(tokens[j+1])) continue;
          const ty=tokens[j+3];
          // Expanded declarations can provide field types too. Unsupported
          // fields still shadow Deref, so keep their names with a null path.
          const vec=ty==="Vec" && tokens[j+4]==="<";
          const borrow=lifetimeOnly && ty==="&" && tokens[j+4]==="'" && tokens[j+5]===tokens[end+4];
          let k=j+(vec ? 5 : borrow ? 6 : 3);
          const path=[tokens[k++]];
          while (tokens[k]==="::") { path.push(tokens[k+1]); k+=2; }
          const named=path.every(id=>/^[a-zA-Z_]\w*$/.test(id));
          if (vec && named && tokens[k]===">" && [",","}","="].includes(tokens[k+1]))
            (def.vectors ??= new Map()).set(tokens[j+1],path);
          const valid=!vec && named && [",","}","="].includes(tokens[k]);
          (def.publicNames ??= new Map()).set(tokens[j+1],valid ? path : null);
          if (depth) continue;
          if (lifetimeOnly && (ty==="Option" || ty==="&")) {
            const field=borrowedField(tokens,j+3,tokens[end+4]);
            if (field) (def.borrowedFields ??= new Map()).set(tokens[j+1],field);
          }
          if (["bool","u8","u32","usize","u128"].includes(ty) && [",","}"].includes(tokens[j+4])) {
            (def.scalarFields ??= new Map()).set(tokens[j+1],ty);
          }
          if (tokens.slice(j+4,j+7).join(" ")==="< str >" && [",","}"].includes(tokens[j+7])) {
            (def.stringFields ??= new Map()).set(tokens[j+1],tokens[j+3]);
          }
        }
      }
      if (kind==="type" && def.parameters?.length===1) {
        const t=def.parameters[0], cow=tokens[end+6];
        if (tokens.slice(end+2,end+14).join(" ")===`< ${t} > = ${cow} < ' static , ${t} > ;`) def.cowAlias=cow;
      }
      if (kind === "enum") {
        if(derivesAt===i&&deriveAttrs.includes("lang"))def.langAttrs=deriveAttrs;
        def.deriveDefault=defaultAt===i;
        def.deriveDebug=debugAt===i;
        def.deriveCopy=copyAt===i;
        def.variants = [];
        def.unitOnly=true;
        let fields=0,tuples=false;
        const brace = enumBody(tokens,end);
        if (brace < 0) throw new SyntaxError("缺少列舉內容 " + name);
        for (let j=brace+1; j<tokens.length && tokens[j] !== "}";) {
          if (tokens[j] === "#") { j=close(j+1, "]"); continue; }
          const variant=identifierName(tokens[j++]);
          def.variants.push(variant);
          if (tokens[j]==="{" || tokens[j]==="(") def.unitOnly=false;
          if (tokens[j]==="{") {
            fields++;
            (def.recordVariants ??= new Set()).add(variant);
          }
          if (tokens[j]==="(") {
            tuples=true;
            (def.variantArity??=new Map()).set(variant,tupleArity(tokens,j));
            if (def.parameters?.length && !def.lifetimes) {
              let field=j+1;
              while (tokens[field]==="#" && tokens[field+1]==="[") field=groupEnd(tokens,field+1);
              const index=def.parameters.indexOf(tokens[field]);
              const single=tokens[field+1]===")" || tokens[field+1]==="," && tokens[field+2]===")";
              (def.variantParameter ??= new Map()).set(variant,single ? index : -1);
            }
          }
          while (j<tokens.length && ![",","}"].includes(tokens[j])) {
            if (["{","(","["].includes(tokens[j])) j=groupEnd(tokens,j);
            else j++;
          }
          if (tokens[j] === ",") j++;
        }
        if (brace===end+2 && depth===0 && (vis==="pub" || vis==="crate") && !foreign)
          def.enumBody=tokens.slice(brace+1,groupEnd(tokens,brace)-1);
        if (brace===end+2 && depth>0 && vis==="pub" && !foreign && !fields) {
          def.expandedEnum=tokens.slice(brace+1,groupEnd(tokens,brace)-1);
          def.expandedDeclaration=declaration(tokens.slice(derivesAt===i?attributesFrom:i,groupEnd(tokens,brace)));
          def.expandedPartialEq=derivesAt===i&&derivePaths.some(path=>path.length===1&&path[0]==="PartialEq");
          if (!def.unitOnly) def.layout="tuple";
        }
        if (tuples && !fields && !depth && !foreign && vis==="pub" && def.parameters?.length===1 && !def.lifetimes)
          def.genericTuple=genericTuple(tokens,end+1,brace);
        if (tuples && !depth && !foreign && def.parameters?.length===1 && !def.lifetimes)
          def.choice=genericChoice(tokens,end+1);
        if (tuples && !depth && !def.choice) def.layout="tuple";
        else if (fields) {
          def.enumMethods=!tuples&&!foreign&&!depth&&brace===end+2&&enumImplStart(tokens,groupEnd(tokens,brace),name)>=0;
          def.layout=def.enumMethods||fields===def.variants.length ? "payload" : "mixed";
        }
      }
    }
    const start = i;
    i = itemEnd(tokens, end);
    // Rust methods do not introduce top-level bindings. Keep the value
    // side of a translated constructor attached to its defining struct
    // across public aliases, star reexports and dependency cycles.
    if (kind==="impl") {
      if (!foreign) indexImpl(scope,tokens,end,i,depth>0);
      if (!foreign && !depth && tokens[end+2]==="for" && tokens[end+4]==="{") {
        const impls=scope.unitImpls ??= new Map(),unit=tokens[end+3];
        const traits=impls.get(unit) ?? new Set<string>();
        traits.add(tokens[end+1]);
        impls.set(unit,traits);
      }
      if (!foreign && !depth && tokens[end+1]==="<" && tokens[end+3]===">" &&
          tokens.slice(end+5,end+9).join(" ")==="< "+tokens[end+2]+" > {") {
        const type=tokens[end+4],param=tokens[end+2];
        for (let j=end+9;j<i-1;j++) {
          if (["(","[","{"].includes(tokens[j])) { j=groupEnd(tokens,j)-1; continue; }
          if (tokens[j]==="pub" && tokens.slice(j,j+12).join(" ")===
              "pub const fn new ( ) -> "+type+" < "+param+" > {")
            (scope.emptyConstructors ??= new Set()).add(type);
        }
      }
      // Record only implementations that actually survived cfg and expansion.
      if (!foreign && name==="Bits" && tokens[end+2]==="for" &&
          tokens.slice(end+4,end+12).join(" ")==="{ const EMPTY : "+tokens[end+3]+" = 0 ;")
        (scope.emptyBits ??= new Set()).add(tokens[end+3]);
      if (!depth && !foreign && name==="Deref" && tokens[end+2]==="for" && tokens[end+4]==="{") {
        const body=tokens.slice(end+5,groupEnd(tokens,end+4)-1).join(" ");
        const m=/^type Target = (\w+) ; fn deref \( & self \) -> & (?:Self :: Target|\1) \{ & self \. (\w+) \}$/.exec(body);
        if (m) (scope.derefs ??= new Map()).set(tokens[end+3],{target:m[1],field:m[2]});
      }
      if (!depth && !foreign && name==="<") {
        if (tokens[end+8]==="Default" && tokens[end+9]==="for") {
          const init=/^impl < (\w+) : Eq \+ Hash > Default for (\w+) < \1 > \{ (?:# \[ inline \] )?fn default \( \) -> Self \{ Self \{ (\w+) : FxHashSet :: with_hasher \( FxBuildHasher \) \} \} \}$/.exec(tokens.slice(end,i).join(" "));
          if (init) (scope.emptySets ??= new Map()).set(init[2],init[3]);
        }
        const impl=slotImpl(tokens,end);
        if (impl) (scope.slotImpls ??= []).push(impl);
        if (tokens[end+5]==="Deref" && tokens[end+6]==="for" && tokens[end+12]==="{") {
          const body=tokens.slice(end,groupEnd(tokens,end+12)).join(" ");
          const m=/^impl < ' (\w+) > Deref for (\w+) < ' \1 > \{ type Target = & ' \1 (\w+) < ' \1 > ; (?:# \[ inline \( always \) \] )?fn deref \( & self \) -> & Self :: Target \{ & self \. (\w+) \} \}$/.exec(body);
          if (m) (scope.derefs ??= new Map()).set(m[2],{target:m[3],field:m[4],borrowed:true});
        }
        for (const action of builderActions(tokens,end,i)) (scope.builderActions ??= []).push(action);
        for (const method of recordMethods(tokens,end,i)) (scope.recordMethods ??= []).push(method);
        const target=borrowedTarget(tokens,end,i);
        if (target) (scope.borrowedTargets ??= new Map()).set(target.name,target);
        const predicates=inherentPredicates(tokens,end,i);
        if (predicates) (scope.inherentPredicates ??= []).push(predicates);
      }
      // Index simple public predicates without retaining implementation bodies.
      if (!depth && !foreign && tokens[end+1]==="<" && tokens[end+2]==="'" && tokens[end+4]===">" &&
          tokens.slice(end+6,end+11).join(" ")==="< ' "+tokens[end+3]+" > {") {
        const stop=groupEnd(tokens,end+10)-1;
        for (let j=end+11;j<stop;j++) {
          if (["(","[","{"].includes(tokens[j])) { j=groupEnd(tokens,j)-1; continue; }
          if (tokens[j]!=="pub" || tokens[j+1]!=="fn" || tokens[j+3]!=="(" || tokens[j+4]!=="self") continue;
          const next=groupEnd(tokens,j+3);
          if (next===j+6 && tokens[next]==="->" && tokens[next+2]==="{")
            (scope.enumResults ??= []).push({receiver:tokens[end+5],method:tokens[j+2],result:tokens[next+1]});
          if (tokens.slice(next,next+3).join(" ")!=="-> bool {") continue;
          const args:string[][]=[];
          let k=j+5;
          while (k<next-1 && tokens[k]==="," && tokens[k+2]===":") {
            k+=3;
            const path=[tokens[k++]];
            while (tokens[k]==="::") { k++; path.push(tokens[k++]); }
            if (tokens.slice(k,k+4).join(" ")!=="< ' "+tokens[end+3]+" >") { k=next; break; }
            k+=4;
            args.push(path);
          }
          if (k===next-1 && args.length) (scope.predicates ??= []).push({receiver:tokens[end+5],name:tokens[j+2],args});
        }
      }
      if (!depth && tokens[end+2]==="{") {
        if (!foreign && (!scope.names.has(name) || scope.names.get(name)?.kind==="enum")) {
          for (let j=end+3;j<i-1;j++) {
            if (["(","[","{"].includes(tokens[j])) { j=groupEnd(tokens,j)-1; continue; }
            if (tokens[j]==="pub" && tokens[j+1]==="fn" && tokens[j+4]==="self") {
              const method=literalMatch(tokens,j,name);
              if (method) {
                const table=scope.enumMatches ??= new Map();
                table.set(name,[...table.get(name) ?? [],method]);
              }
            }
            if (tokens[j]==="pub" && tokens[j+1]==="fn" && tokens.slice(j+3,j+8).join(" ")==="( & self ) ->" &&
                tokens[j+9]==="{") (scope.enumAccessors ??= new Map()).set(name+"::"+tokens[j+2],tokens[j+8]);
          }
        }
        if (!foreign) for (const [id,ctor] of checkedConstructors(tokens,end,i-1)) {
          const table=scope.constructors ??= new Map(),key=name+"::"+id;
          if (table.has(key)) ctor.field="";
          table.set(key,ctor);
        }
        if (!foreign) for (const [id,constant] of recordConstants(tokens,end,i-1)) {
          const table=scope.recordMembers ??= new Map();
          const members=table.get(name) ?? new Map<string,RecordConstant>();
          if (members.has(id)) constant.literal="";
          members.set(id,constant);
          table.set(name,members);
        }
        for (const [id,constant] of indexConstants(tokens,end)) {
          const table=scope.indexMembers ??= new Map();
          const members=table.get(name) ?? new Map<string,IndexConstant>();
          members.set(id,constant);
          table.set(name,members);
        }
      }
      let at=end+1;
      if (tokens[at]==="<" && tokens[at+1]==="'" && tokens[at+3]===">") at+=4;
      const def=scope.names.get(tokens[at++]);
      if (def?.kind==="struct") {
        if (tokens[at]==="<" && tokens[at+1]==="'" && tokens[at+3]===">") at+=4;
        if (tokens[at]==="{") {
          let method=visibility(tokens,at+1).end;
          if (tokens[method]==="const") method++;
          if (tokens[method]==="fn" && tokens[method+1]==="new") def.hasConstructor=true;
        }
      }
    }
    if (kind === "macro_rules" && name === "!") {
      const macro = identifierName(tokens[end+2]);
      const def: SymbolDef = {owner:scope,kind:"macro",vis:exported ? "pub" : "crate",name:macro};
      scope.localMacros.set(macro,def);
      if (exported) scope.crate.macros.set(macro,def);
      exported = false;
      const body=tokens.slice(end+4,groupEnd(tokens,end+3)-1);
      const rules = importRules(body);
      if (body.includes("derive")) {
        const derives=importRules(body,true,true);
        if (derives.length) def.deriveRules=derives;
      }
      if (builtinAt===start) def.builtinMacro=true;
      if (!rules.length && (hasAbsolutePath(body) || def.vis==="pub" && (body.includes("expr") || body.includes("pat") || body.includes("pat_param") || definingTrait(body)))) def.expressionRules=importRules(body,true);
      if (!rules.length && body.includes("impl")) def.boundRules=importRules(body,true);
      // A leaf helper that emits only bindings still needs to match
      // when selected by an exported macro. Keep it out of item scanning.
      if(!rules.length && !def.expressionRules && !def.builtinMacro)
        def.invocationOnlyRules=def.boundRules ?? importRules(body,true);
      def.macroRules=rules;
      scope.textual={name:macro,rules,def,previous:scope.textual};
      if (rules.length) scope.rules.set(macro,rules);
      else scope.rules.delete(macro);
      continue;
    }
    if (kind === "macro") {
      const rules=namedRules(tokens,end+2);
      if (rules.length) scope.rules.set(name,rules);
      continue;
    }
    let invocation = end + Number(kind==="::");
    while (tokens[invocation+1] === "::") invocation+=2;
    if (tokens[invocation+1] === "!") {
      const macro = identifierName(tokens[invocation]);
      const path = invocation === end ? scope.uses.find(u=>u.local===macro && !u.extern)?.path : macroInvocationPath(tokens,end,invocation);
      const external = path && (path[0].startsWith("$crate:") || externAvailable(scope.crate,path[0]) || scope.crate.dependencies.has(path[0]))
        ? scope.crate.sourceRules(scope.crate,path)
        : undefined;
      let rules = external?.rules;
      if (invocation === end) {
        let binding=scope.textual;
        while (binding && binding.name!==macro) binding=binding.previous;
        rules = binding?.rules ?? scope.rules.get(macro) ?? rules;
      } else if (kind === "crate" && invocation === end+2) {
        // A plain macro_rules is not a crate member. Expand known root
        // bindings now (including their impls), defer other paths to lookup.
        let root=scope;
        while (root.parent) root=root.parent;
        const binding=root.uses.find(u=>u.local===macro && root.macroUses?.has(u));
        const def=binding ? root.macroUses?.get(binding) : scope.crate.macros.get(macro);
        rules=def?.macroRules ?? rules;
      }
      if (rules) {
        const args = tokens.slice(invocation+3,groupEnd(tokens,invocation+2)-1);
        const origin=rules===external?.rules ? external.origin : "crate";
        const expanded = expandImports(rules,args,origin);
        if (expanded) {
          recordItemReplay(rules,{scope,args,tokens:expanded,depth,origin,textual:scope.textual});
          const count=scope.modules.length;
          scan(scope,configure(expanded,scope.crate.cfg,true),child,depth+1);
          for(let j=count;j<scope.modules.length;j++){
            const body=scope.modules[j].body;
            if(body&&!inlineOrigins.has(body))inlineOrigins.set(body,expanded);
          }
          if (!depth && path && rules===external?.rules && path.at(-1)==="bitflags")
            recordFlags(scope,path,args,tokens.slice(end,groupEnd(tokens,invocation+2)).join(" "));
        }
      } else if (["(","[","{"].includes(tokens[invocation+2])) {
        capture(end,invocation+2,false);
        const args=tokens.slice(invocation+3,groupEnd(tokens,invocation+2)-1);
        const flagSource=!depth && macro==="bitflags" ? tokens.slice(end,groupEnd(tokens,invocation+2)).join(" ") : undefined;
        scope.calls.push({path:macroInvocationPath(tokens,end,invocation),args,flagSource,textual:scope.textual});
      }
      continue;
    }
    if (i <= start) throw new SyntaxError("非預期的模組結尾");
    scanLocals(scope,tokens,start,i,[],scope.textual,depth);
  }
}

// Item macros inside a function can emit local functions of their own.
// Keep their imports in the generated function body.
function functionItem(tokens:string[]) {
  let i=visibility(tokens,0).end;
  while (["const","async","unsafe"].includes(tokens[i])) i++;
  return tokens[i]==="fn";
}

function definingTrait(tokens:string[]) {
  return tokens.some((t,i)=>t==="as" && tokens[i+1]==="$" && tokens[i+2]==="crate");
}

function blockRules(rules:Rule[],args:string[],binding?:TextualMacro,textual=binding) {
  // A function-local wrapper can forward an expression containing another
  // invocation. Match the wrapper first so discarded arguments stay opaque.
  if (binding?.local && rules.some(({expansion:e})=>e[0]==="{" && (e.includes("!") || args.includes("!")))) return true;
  if (binding && rules.some(({expansion:e})=>e.some((t,i)=>{
    if (t!=="!" || e[i-2]==="::") return false;
    for (let prev=textual;prev;prev=prev.previous)
      if (prev.name===e[i-1]) return prev!==binding && prev.rules.some(r=>r.expansion.includes("use"));
    return false;
  }))) return true;
  return rules.some(({expansion:e})=>
    ((e.includes("use") || args.includes("use")) && (e[0]==="{" || functionItem(e))) || (e[0]==="$" && e[1]==="crate" && e.includes("!")));
}

function scanLocals(scope:Scope,tokens:string[],start:number,i:number,frames:Use[][],textual?:TextualMacro,depth=0) {
  let opaqueUntil=start;
  const bindings:(TextualMacro|undefined)[]=[];
  for (let j=start; j<i; j++) {
    if (frames.length && j>=opaqueUntil && tokens[j]==="macro_rules" && tokens[j+1]==="!" &&
        ["(","[","{"].includes(tokens[j+3])) {
      const end=groupEnd(tokens,j+3);
      textual={name:tokens[j+2],local:true,rules:importRules(tokens.slice(j+4,end-1),true),previous:textual};
      j=end-1;
      continue;
    }
    if (frames.length && j>=opaqueUntil && tokens[j+1]==="!" &&
        ["(","[","{"].includes(tokens[j+2]) && /^[a-zA-Z_]\w*$/.test(tokens[j])) {
      const end=groupEnd(tokens,j+2);
      opaqueUntil=end;
      let first=j;
      while (first>=start+2 && tokens[first-1]==="::" && !leadingSeparator(tokens,first-1) &&
          (/^[a-zA-Z_]\w*$/.test(tokens[first-2]) || tokens[first-2].startsWith("$crate:"))) first-=2;
      if (first>start && tokens[first-1]==="::" && leadingSeparator(tokens,first-1)) first--;
      const path=macroInvocationPath(tokens,first,j);
      let binding=path.length===1 ? textual : undefined;
      while (binding && binding.name!==tokens[j]) binding=binding.previous;
      const args=tokens.slice(j+3,end-1);
      if (!binding || blockRules(binding.rules,args,binding,textual) || binding.def && (binding.def.expressionRules ?? binding.rules).some(r=>hasAbsolutePath(r.expansion)))
        (scope.blockCalls??=[]).push({path,args,frames:[...frames],textual,depth});
    }
    // An invocation's argument trees are not independent Rust blocks.
    // Only scan their imports if the selected rule expands them.
    if (j<opaqueUntil) {
      if (tokens[j-1]!=="::" || tokens[j-2]==="self") scope.references.add(tokens[j]);
      if (tokens[j+1]==="::") scope.qualified.add(tokens[j]);
      continue;
    }
    if (tokens[j] === "{") { frames.unshift([]); bindings.push(textual); }
    if (tokens[j] === "}") { frames.shift(); textual=bindings.pop(); }
    const local=frames.length && localEnumAt(tokens,j,i);
    if (local) {
      recordLocalType(scope,frames[0],local.name,"enum",local.variants);
      j=local.last;
      continue;
    }
    if (frames.length && (tokens[j]==="struct" || tokens[j]==="union") && pathIdentifier(tokens[j+1]))
      recordLocalType(scope,frames[0],identifierName(tokens[j+1]),tokens[j]);
    if (frames.length && tokens[j] === "mod" && tokens[j+2] === "{" && tokens[j-1] !== "::") {
      const end = groupEnd(tokens,j+2);
      scope.localModules.push({name:identifierName(tokens[j+1]),body:tokens.slice(j+3,end-1),frame:frames[0],textual});
      j=end-1;
      continue;
    }
    if (tokens[j] === "use" && tokens[j+1] !== "$" && tokens[j+1] !== "<" && tokens[j-1] !== "$" && tokens[j-1] !== "::" &&
        ["{",";","}"].includes(tokens[j-1])) {
      const local: Directives = {uses:[],modules:[]};
      const next = readDirective(tokens,j,local);
      if (next > j) {
        frames[0]?.push(...local.uses);
        for (const use of local.uses) scope.locals.push({use,frames:[...frames]});
        j = next-1;
        continue;
      }
    }
    if (tokens[j-1] !== "::" || tokens[j-2]==="self") scope.references.add(tokens[j]);
    if (tokens[j+1] === "::") scope.qualified.add(tokens[j]);
  }
}


function recordLocalType(scope:Scope,frame:Use[],name:string,kind:string,variants?:string[],localMethods?:InherentFunctions,impls?:NamedImpl[]) {
  const types=scope.localTypes.get(frame) ?? new Map<string,SymbolDef>();
  types.set(name,{owner:scope,name,kind,variants,vis:"",localMethods,localImpls:impls?.length ? {frame,items:impls} : undefined});
  scope.localTypes.set(frame,types);
}

function ancestor(scope: Scope, vis: Visibility): Scope | undefined {
  if (vis === "pub") return;
  if (!vis || vis === "self") return scope;
  const parts = (vis.startsWith("in ") ? vis.slice(3) : vis).split("::");
  const chain: Scope[] = [];
  for (let s: Scope | undefined = scope; s; s=s.parent) chain.unshift(s);
  if(vis.startsWith("in ")&&scope.crate.edition!=="2015"&&!["crate","super","self"].includes(parts[0]))
    throw new SyntaxError("可見性路徑需要 crate、self 或 super");
  let i = parts[0] === "crate" || !["self","super"].includes(parts[0]) ? 0 : chain.length-1;
  if (parts[0] === "crate" || parts[0] === "self") parts.shift();
  for (const part of parts) {
    if (part === "super") i--;
    else if (chain[i+1] && chain[i]?.children.get(part) === chain[i+1]) i++;
    else throw new SyntaxError("可見性必須指向上層模組");
    if (!chain[i]) throw new SyntaxError("可見性超出 crate");
  }
  return chain[i];
}

function visible(item: Pick<Resolved,"via"|"vis">, from: Scope): boolean {
  const limit = ancestor(item.via, item.vis);
  if (!limit) return true;
  for (let s: Scope | undefined = from; s; s = s.parent) if (s === limit) return true;
  return false;
}

export function moduleIndex(source: string, destination: string, flags: ReadonlySet<string> = hostCfg(), macroFiles: ReadonlyMap<string,{file:string|string[]; features?:string[]}> = new Map(), library?: string, crateSources: readonly string[] = [], pins:DependencyPins=new Map(), outDirs:ReadonlyMap<string,string>=new Map(), macroEnv:ReadonlyMap<string,string>=new Map(), targets:AuditTargets={}) {
  const root = resolve(source);
  // Some manifests under compiler/ point through ../library. Only access
  // that tree if explicitly provided; never write an output for it.
  const libraryRoot = library ? realpathSync(library) : undefined;
  const upstreamLibrary = resolve(root,"../library");
  function within(dir:string,file:string) {
    return file.startsWith(dir+sep) && existsSync(file) && realpathSync(file).startsWith(realpathSync(dir)+sep);
  }
  const out = resolve(destination);
  // Read explicitly supplied macro definitions as data. Never execute dependencies.
  const prelude = new Set<string>();
  const macroSources = new Map<string,Map<string,Rule[]>>();
  for (const [sourcePath,{file,features=[]}] of macroFiles) {
    const [name,...modules]=sourcePath.split("::");
    const cfg = new Set([...flags,...features.map(f=>"feature="+f)]);
    const rules = macroSources.get(name) ?? new Map<string,Rule[]>();
    for (const sourceFile of Array.isArray(file) ? file : [file]) {
      const tokens = configure(rustTokens(readFileSync(sourceFile,"utf8")),cfg,true);
      for (let i=0;i<tokens.length;) {
        if (tokens[i] === "#" && tokens[i+1] === "[") {
          const end = groupEnd(tokens,i+1);
          if (tokens[i+2] === "macro_export" && tokens[end] === "macro_rules" && tokens[end+1] === "!") {
            const id = identifierName(tokens[end+2]);
            if (rules.has(id)) throw new SyntaxError("重複匯出巨集 " + name + "::" + id);
            const arms = importRules(tokens.slice(end+4,groupEnd(tokens,end+3)-1));
            if (arms.length) {
              rules.set(id,arms);
              if (name==="std" || name==="core") prelude.add(name+"::"+id);
            }
          }
          i=end;
        } else if (tokens[i]==="pub" && tokens[i+1]==="macro" && tokens[i+3]==="{") {
          const id=[...modules,identifierName(tokens[i+2])].join("::");
          const end=groupEnd(tokens,i+3);
          const arms=importRules(tokens.slice(i+4,end-1));
          if (rules.has(id)) throw new SyntaxError("重複匯出巨集 " + name + "::" + id);
          if (arms.length) rules.set(id,arms);
          i=end;
        } else {
          const end = itemEnd(tokens,i);
          if (end <= i) throw new SyntaxError("非預期的巨集來源結尾");
          i = end;
        }
      }
    }
    macroSources.set(name,rules);
  }

  const included=new Set<string>();
  function includes(file:string,tokens:string[], cfg:ReadonlySet<string>, discovery:boolean, sourceRoot=root, stack:string[]=[]):string[] {
    if (!tokens.includes("include")) return tokens;
    if (stack.includes(file)) throw new SyntaxError("循環 include! " + file);
    const result:string[] = [];
    for (let i=0;i<tokens.length;) {
      if (tokens[i] === "include" && tokens[i+1] === "!" && tokens[i+2] === "(" && tokens[i+4] === ")" && tokens[i+3].startsWith('"')) {
        const path = resolve(dirname(file),JSON.parse(tokens[i+3]));
        if (!within(sourceRoot,path)) {
          throw new SyntaxError("無法讀取 include! " + path);
        }
        if (discovery && sourceRoot===root) included.add(relative(root,path));
        const body = configure(rustTokens(readFileSync(path,"utf8"),!discovery),cfg,discovery,discovery);
        const expanded=includes(path,body,cfg,discovery,sourceRoot,[...stack,file]);
        const nested=includedModules.get(expanded);
        for (let j=0;j<expanded.length;j++) {
          if (discovery && (expanded[j]==="mod"||expanded[j]==="fn"||expanded[j]==="enum")) {
            const origins=includedModules.get(result) ?? new Map<number,string>();
            origins.set(result.length,nested?.get(j) ?? path);
            includedModules.set(result,origins);
          }
          result.push(expanded[j]);
        }
        i+=5;
        if (tokens[i] === ";") i++;
      } else if (["(","[","{"].includes(tokens[i]) && (tokens[i-1]==="!" || tokens[i-3]==="macro_rules")) {
        const end=groupEnd(tokens,i);
        while (i<end) result.push(tokens[i++]);
      } else result.push(tokens[i++]);
    }
    return result;
  }
  const crates = new Map<string, Crate>();
  const owners = new Map<string, Crate>();
  const builds = new Map<string, Crate>();
  const extra=new Map<string,Crate>();
  const testRoots:Crate[]=[];
  const inactiveEntries=new Map<string,string>();
  const setupTests:(()=>void)[]=[];
  const generators=new Map<Crate,{file:string;deps:Map<string,string>}>();
  const derivePaths=generatedImports(out,"@rc2ts/derive/");
  const externalTypes=packageTypes(out);
  const typePaths=generatedImports(out,"type:");
  const signatureFiles=new Map<string,string>();
  const namespaceRequests=new Map<string,Set<EnumNamespace>>();
  const runtimeCompatUsers=new Set<string>();
  const inputCollectionUsers=new Set<string>();
  const indexInputs=new WeakMap<NonNullable<SymbolDef["expansion"]>,string>();
  const indexAliases=new Map<string,string>();
  const enumPaths=generatedImports(out,"enum:");
  const enumDefaults=new WeakMap<SymbolDef,{exported:boolean;member:string}>();
  const matchedEnums=new WeakSet<SymbolDef>();
  // A String constructor can occur between unit variants. Resolve its
  // field in the defining crate, independently of the consumer's prelude.
  const stringEnums=new WeakMap<SymbolDef,string|null>();
  function stringEnum(def:SymbolDef) {
    if (def.layout!=="tuple" || !def.enumBody || def.recordVariants || def.choice ||
        def.owner.crate.sourceRoot!==root || tsName(def.name)!==def.name) return;
    if (stringEnums.has(def)) return stringEnums.get(def);
    const items=tupleMembers(def.enumBody);
    if (!items || !items.some(m=>m.path)) return;
    const scope=def.owner;
    const string=follow(scope,["","std","string","String"]);
    if (!string || string.def.kind!=="struct" || sysroot.get(string.def.owner.crate.name)!==string.def.owner.crate) return;
    for (const {path} of items) if (path) {
      let item=follow(scope,path);
      if (!item && path.length===1 && path[0]==="String" && !scope.noPrelude && !scope.typePrelude)
        item=follow(scope,["","std","prelude","rust_"+scope.crate.edition,"String"]);
      if (!item || item.variant || item.def!==string.def || !visible(item,scope)) {
        stringEnums.set(def,null);
        return;
      }
    }
    const code=tupleObject(def.name,items,()=>"string")+"\n";
    stringEnums.set(def,code);
    return code;
  }
  // Option reserves null, so only accept scalar payloads that cannot
  // themselves be null. Check bindings in the enum's defining module.
  const scalars=new Map([["u32","number"],["i32","number"],["bool","boolean"],["u64","bigint"],["i64","bigint"]]);
  const optionalScalars=new Set(scalars.keys());
  function scalarEnum(def:SymbolDef) {
    const string=stringEnum(def);
    if (string) return string;
    if (def.layout!=="tuple" || !def.enumBody?.includes("Option") || def.recordVariants || def.choice ||
        def.parameters?.length!==0 || def.lifetimes || def.owner.crate.sourceRoot!==root || tsName(def.name)!==def.name) return;
    const items=tupleMembers(def.enumBody,optionalScalars);
    if (!items?.some(m=>m.path)) return;
    const owner=def.owner;
    if (owner.typePrelude===false || owner.uses.some(u=>u.glob) ||
        ["Option",...items.flatMap(m=>m.path ?? [])].some(id=>owner.names.has(id) ||
          owner.uses.some(u=>u.local===id))) return;
    return tupleObject(def.name,items,([type])=>scalars.get(type)!+" | null")+"\n";
  }
  function projectScalar(def:SymbolDef,key:string) {
    const code=scalarEnum(def)!;
    checkSimilarity(key,"pub enum "+def.name+" { "+def.enumBody!.join(" ")+" }",code);
    return code;
  }
  type VerifiedIndex={record:SymbolDef;index:NonNullable<ReturnType<typeof indexType>>};
  type IndexedEnum={items:{name:string;type:string}[];types:Map<string,VerifiedIndex|null>};
  const indexedEnums=new WeakMap<SymbolDef,IndexedEnum>();
  function indexEnum(def:SymbolDef) {
    if (def.layout!=="tuple" || !def.enumBody || def.recordVariants || def.choice || def.owner.inline.length ||
        def.owner.crate.sourceRoot!==root || tsName(def.name)!==def.name || def.name==="v") return;
    if (indexedEnums.has(def)) return indexedEnums.get(def);
    const members=tupleMembers(def.enumBody);
    if (!members?.length || members.some(m=>m.path?.length!==1) || !members.some(m=>m.path![0]!=="u32")) return;
    const items=members.map(m=>({name:m.name,type:m.path![0]}));
    const types=new Map<string,VerifiedIndex|null>();
    for (const {type} of items) {
      if (types.has(type)) continue;
      const item=lookup(def.owner,type,new Set());
      if (type==="u32") {
        if (item) return;
        types.set(type,null);
        continue;
      }
      const record=item?.def;
      if (!item || item.variant || !visible(item,def.owner) || !record || record.kind!=="struct" ||
          record.vis!=="pub" || record.owner.crate.sourceRoot!==root || record.owner.inline.length) return;
      const index=indexType(record.name,record.expansion);
      if (!index) return;
      types.set(type,{record,index});
    }
    const result={items,types};
    indexedEnums.set(def,result);
    return result;
  }
  type TupleShape={code:string;deps:Map<string,SymbolDef>;named?:ReturnType<typeof namedFields>};
  const tupleShapes=new WeakMap<SymbolDef,TupleShape|null>();
  function genericShape(def:SymbolDef) {
    const input=def.genericTuple;
    if (!input || def.owner.crate.sourceRoot!==root || def.owner.inline.length) return;
    if (tupleShapes.has(def)) return tupleShapes.get(def);
    const valid=(item:Resolved|undefined)=>item && !item.variant && visible(item,def.owner) &&
      item.def.owner.crate.sourceRoot===root && !item.def.owner.inline.length && item.def.vis==="pub" &&
      !item.def.generated && !item.def.inferred && !item.def.foreign && !item.def.expansion;
    const trait=follow(def.owner,[input.bound]);
    if (!trait || !valid(trait) || !trait.def.slots || [...input.slots].some(s=>!trait.def.slots!.has(s))) return;
    const deps=new Map<string,SymbolDef>();
    const code=tupleShape(input,(path,arity)=>{
      const item=follow(def.owner,path),local=path.at(-1)!;
      if (!item || !valid(item) || [def.name,input.bound,input.param].includes(local)) return false;
      const dep=item.def;
      if (dep===def || dep.lifetimes || dep.parameters?.length!==arity ||
          !["enum","struct","type"].includes(dep.kind) || (deps.has(local) && deps.get(local)!==dep)) return false;
      deps.set(local,dep);
      return true;
    });
    const shape:TupleShape|null=code ? {code,deps} : null;
    if(shape&&deps.size)for(const group of def.owner.importGroups??[]){
      const named=namedFields(input,group,u=>{
        const item=imported(def.owner,u);
        return !!item&&!!valid(item)&&item.def===(u.local===input.bound?trait.def:deps.get(u.local));
      });
      if(named){shape.named=named;break;}
    }
    tupleShapes.set(def,shape);
    return shape;
  }
  function projectable(def:SymbolDef) {
    return !!genericShape(def) || (!!def.enumBody && (def.unitOnly || !!scalarEnum(def) || !!indexEnum(def)));
  }
  function projectUnit(def:SymbolDef,body:string[],key:string) {
    const projection=numericEnum(def.name,body,key,def.deriveDefault);
    if (projection.selected) enumDefaults.set(def,{exported:projection.hasDefault,member:projection.selected});
    const methods=def.owner.enumMatches?.get(def.name);
    if (methods && projection.variants && def.enumBody===body && !def.expansion && !projection.selected) {
      const ts=enumWithMatches(def.name,body,projection.ts,projection.variants,methods,compatSpecifier);
      if (ts!==projection.ts) matchedEnums.add(def);
      return ts;
    }
    return projection.ts;
  }
  const dependencyPaths=generatedImports(out,"dep:");
  const config = join(out, "tsconfig.json");
  const marker = "Generated by rc2ts.";
  const previous = existsSync(config) ? readFileSync(config, "utf8") : undefined;
  const managed = previous === undefined || previous.startsWith("// " + marker + "\n") ||
    previous.startsWith('{\n  "$comment": "' + marker + '",\n');
  const priorPaths=managed && previous ? JSON.parse(previous.replace(/^\/\/ Generated by rc2ts\.\n/,"")).compilerOptions?.paths : undefined;
  const moduleAliases=new Map<string,Map<string,{dep:Scope;via?:string}>>();
  const requested = new Map<string, Map<string,string>>();
  function register(consumer:string, name:string, source:string) {
    const bindings = requested.get(consumer) ?? new Map<string,string>();
    if (bindings.has(name) && bindings.get(name)!==source) throw new SyntaxError("Rust 路徑衝突 " + name);
    bindings.set(name,source);
    requested.set(consumer,bindings);
  }
  const target = (file: string) => join(out, relative(root, file)).replace(/\.rs$/, ".ts");

  const featurePackages=new Map<string,PackageFeatures>();
  const cfgChanges=new Map<string,Map<string,boolean>>();
  for (const enable of [true,false]) {
    for (const rule of (enable ? targets.cfg : targets.withoutCfg) ?? []) {
      const match=/^(\w+):([A-Za-z_]\w*(?:=.*)?)$/.exec(rule);
      if (!match) throw new SyntaxError("未知 cfg 目標 "+rule);
      const [,pkg,flag]=match;
      let changes=cfgChanges.get(pkg);
      if (!changes) cfgChanges.set(pkg,changes=new Map());
      if (changes.has(flag) && changes.get(flag)!==enable) throw new SyntaxError("cfg 設定衝突 "+rule);
      changes.set(flag,enable);
    }
  }
  const requestedFeatures=new Set(targets.features);
  const noDefaults=new Set(targets.noDefaultFeatures);
  const featureRoots:string[]=[];
  const selected=new Set(targets.crateRoots);
  const missingRoots=new Set(selected);
  const manifests=[...new Bun.Glob("**/Cargo.toml").scanSync({cwd:root,absolute:true})];
  const sysroot=new Map<string,Crate>();
  if (libraryRoot) for (const name of ["core","alloc","std","proc_macro","test"]) {
    const path=join(libraryRoot,name,"Cargo.toml");
    if (within(libraryRoot,path)) manifests.push(path);
  }
  // Explicit, read-only package directories. Do not guess registry paths or
  // resolve an undeclared package just because its source was supplied.
  const packages=new Map<string,{dir:string; version:string}[]>();
  const macroOrigins=new Map<string,Crate>();
  const packageRoots=new Map<string,string>();
  for (const source of crateSources) {
    const dir=realpathSync(source);
    const path=join(dir,"Cargo.toml");
    if (!within(dir,path)) throw new SyntaxError("找不到套件清單 " + path);
    const {package:spec}=Bun.TOML.parse(readFileSync(path,"utf8")) as {package?:{name?:string;version?:string}};
    if (!spec?.name || typeof spec.version!=="string") throw new SyntaxError("套件缺少名稱或版本 " + path);
    const entries=packages.get(spec.name) ?? [];
    if (entries.some(e=>e.version===spec.version)) throw new SyntaxError("重複套件 " + spec.name);
    entries.push({dir,version:spec.version});
    packages.set(spec.name,entries);
    packageRoots.set(dir,spec.name+"-"+spec.version);
    manifests.push(path);
  }
  // A shared registry source can have different transitive versions and
  // enabled features in each workspace. Keep physical paths for file I/O.
  const contexts=new Map<string,LockWorkspace[]>();
  if (pins.workspaces && pins.workspaces.length>1) {
    for (const workspace of pins.workspaces) for (const id of workspace.packages) {
      const entries=contexts.get(id) ?? [];
      entries.push(workspace);
      contexts.set(id,entries);
    }
  }
  function packageKey(dir:string,id:string,workspace?:LockWorkspace) {
    const all=contexts.get(id);
    return workspace && all && all.length>1 && all.includes(workspace)
      ? dir+"\0"+workspace.id : dir;
  }
  function supplied(consumer:string,key:string,value:string|{package?:string;version?:string},workspace?:LockWorkspace) {
    const name=typeof value==="string" ? key : value.package ?? key;
    const version=typeof value==="string" ? value : value.version;
    if (!version) return;
    const range=/^\d+(?:\.\d+){0,2}(?:-[-.\w]+)?$/.test(version) ? "^"+version : version;
    const versions=(workspace?.pins ?? pins).get(consumer+"/"+name);
    const candidates=packages.get(name)?.filter(e=>(!versions || versions.has(e.version)) && Bun.semver.satisfies(e.version,range));
    if (candidates?.length===1) return packageKey(candidates[0].dir,name+"@"+candidates[0].version,workspace);
  }
  function manifestInstances(manifest:string) {
    const spec = Bun.TOML.parse(readFileSync(manifest, "utf8")) as {
      package?: {name?: string; version?:string; edition?: string; build?: string|boolean; autotests?:boolean}; lib?: {name?: string; path?: string;test?:boolean;"proc-macro"?:boolean};
      test?:Parameters<typeof integrationTests>[1];
      target?:Record<string,DependencyTables>;
      bin?: {path?:string}[];
      features?: Record<string,string[]>;
    } & DependencyTables;
    const consumer=spec.package?.name+"@"+spec.package?.version;
    const dir = dirname(manifest);
    const suppliedPackage=packageRoots.has(dir);
    const locks=contexts.get(consumer);
    const selectedLocks=locks && (suppliedPackage || locks.length===1) ? locks : [undefined];
    return selectedLocks.map(workspace=>({manifest,spec,consumer,dir,suppliedPackage,workspace}));
  }
  const instances=manifests.flatMap(manifestInstances);
  const loaded=new Set(manifests.filter(file=>libraryRoot && file.startsWith(libraryRoot+sep)).map(file=>realpathSync(file)));
  const libraryHelpers=new Set<string>();
  // Follow sysroot path dependencies without exposing their private crates
  // in the compiler's extern prelude. Only read the supplied library tree.
  function libraryDependency(dir:string) {
    const file=join(dir,"Cargo.toml");
    if (!libraryRoot || !within(libraryRoot,file)) return;
    const manifest=realpathSync(file);
    if (!loaded.has(manifest)) {
      loaded.add(manifest);
      libraryHelpers.add(manifest);
      instances.push(...manifestInstances(manifest));
    }
    return dirname(manifest);
  }
  for (const {manifest,spec,consumer,dir,suppliedPackage,workspace} of instances) {
    const name = spec.lib?.name ?? spec.package?.name?.replaceAll("-", "_");
    if (!name) continue;
    let lib = resolve(dir, spec.lib?.path ?? "src/lib.rs");
    const instance=suppliedPackage ? packageKey(dir,consumer,workspace) : dir;
    const standard=!suppliedPackage && libraryRoot && manifest.startsWith(libraryRoot+sep);
    let sourceRoot = suppliedPackage ? dir : standard ? libraryRoot : root;
    if (!suppliedPackage && !standard && libraryRoot && lib.startsWith(upstreamLibrary+sep)) {
      lib=resolve(libraryRoot,relative(upstreamLibrary,lib));
      if (!within(libraryRoot,lib)) continue;
      sourceRoot=libraryRoot;
    }
    const entry = spec.lib || existsSync(lib) ? lib : resolve(dir,spec.bin?.[0]?.path ?? "src/main.rs");
    if (!entry.startsWith(sourceRoot + sep) || (sourceRoot!==root && !within(sourceRoot,entry))) continue;
    const dependencies = new Map<string,string>();
    const external = new Set<string>();
    const cfg=standard && name==="core" ? new CoreCfg(flags) : new Set(flags);
    // Apply the same crate-local flags to target dependencies and source items.
    if (sourceRoot===root) for (const [flag,enable] of cfgChanges.get(name) ?? []) {
      if (enable) cfg.add(flag);
      else cfg.delete(flag);
    }
    const tables:DependencyTables[]=[spec];
    const triple=targetTriple(cfg);
    for (const [condition,table] of Object.entries(spec.target ?? {})) {
      if (condition===triple || (condition.startsWith("cfg(") && cfgMatches(rustTokens(condition).slice(2,-1),cfg))) tables.push(table);
    }
    const edges:Edge[]=[];
    const conditional=new Set<string>();
    const rules={...spec.features};
    const named=new Set(Object.values(rules).flat());
    function collect(kind:keyof DependencyTables,local:Map<string,string>,other:Set<string>) {
      for (const table of [spec,...Object.values(spec.target ?? {})]) {
        for (const [key,value] of Object.entries(table[kind] ?? {})) {
          conditional.add(key.replaceAll("-","_"));
          if (typeof value==="object" && value.optional && !named.has("dep:"+key)) rules[key]??=["dep:"+key];
        }
      }
      for (const table of tables) for (const [key,value] of Object.entries(table[kind] ?? {})) {
        const alias=key.replaceAll("-","_");
        const path=typeof value==="object" && value.path ? resolve(dir,value.path) : undefined;
        const target=standard ? path && libraryDependency(path) : path ?? supplied(consumer,key,value,workspace);
        edges.push({key,value,target,bind(){
          if (target) local.set(alias,target);
          else other.add(alias);
        }});
      }
    }
    collect("dependencies",dependencies,external);
    const initial=[...flags].filter(f=>f.startsWith("feature=")).map(f=>f.slice(8));
    const entryRoot=sourceRoot===root && (!selected.size || selected.has(name));
    if (entryRoot && existsSync(entry)) missingRoots.delete(name);
    if (!suppliedPackage && !libraryHelpers.has(manifest) && (entryRoot || sourceRoot!==root)) {
      featureRoots.push(dir);
      // Suppress only the root request. A dependency can still activate
      // default through the normal feature unification rules.
      if (sourceRoot!==root || !noDefaults.delete(name)) initial.push("default");
    }
    featurePackages.set(instance,{cfg,rules,edges,initial});
    for (const rule of targets.features ?? []) {
      const [pkg,feature]=rule.split(":");
      if (pkg===name && sourceRoot===root) {
        requestedFeatures.delete(rule);
        if (rule.split(":").length!==2 || !Object.hasOwn(rules,feature)) throw new SyntaxError("未知 feature "+rule);
        initial.push(feature);
      }
    }
    const crate:Crate = {name, entry, sourceRoot, conditional, procMacro:spec.lib?.["proc-macro"], edition: spec.package?.edition ?? "2015", dependencies, cfg, external, macroSources, prelude, sourceRules, imports:new Map<string,string>(), macros:new Map<string,SymbolDef>()};
    crate.binary=entry!==lib;
    if (targets.tests && entryRoot) {
      const testDeps=new Map<string,string>(),testExternal=new Set<string>();
      collect("dev-dependencies",testDeps,testExternal);
      setupTests.push(()=>{
        const dev=new Map([...dependencies,...testDeps]),other=new Set([...external,...testExternal]);
        const base={...crate,cfg:new Set([...crate.cfg,"test"]),dependencies:dev,external:other};
        if (spec.lib?.test!==false && existsSync(entry)) testRoots.push({...base,target:"unit",imports:new Map(),macros:new Map()});
        for (const [path,test] of integrationTests(dir,spec.test ?? [],spec.package?.autotests!==false)) {
          if (!within(root,path)) throw new SyntaxError("測試入口不存在或超出來源樹 "+path);
          const missing=test["required-features"]?.filter(f=>!crate.cfg.has("feature="+f));
          if (missing?.length) {
            inactiveEntries.set(path,"測試入口缺少 feature "+missing.join(", "));
            continue;
          }
          const deps=new Map(dev);
          if (entry===lib && existsSync(lib)) deps.set(name,dir);
          const target:Crate={...base,name:(test.name ?? path.split(sep).at(-1)!.slice(0,-3)).replaceAll("-","_"),
            entry:path,target:"integration",procMacro:false,dependencies:deps,imports:new Map(),macros:new Map()};
          extra.set(path,target);
          testRoots.push(target);
        }
      });
    }
    if (standard && !libraryHelpers.has(manifest)) sysroot.set(name,crate);
    if (instance!==dir) crate.lockScope=workspace?.id;
    owners.set(instance, crate);
    const build = resolve(dir,typeof spec.package?.build === "string" ? spec.package.build : "build.rs");
    if (spec.package?.build !== false && within(sourceRoot,build)) {
      const buildDeps = new Map<string,string>();
      const buildExternal = new Set<string>();
      collect("build-dependencies",buildDeps,buildExternal);
      generators.set(crate,{file:build,deps:buildDeps});
      if (sourceRoot===root) builds.set(build,{...crate,entry:build,procMacro:false,dependencies:buildDeps,external:buildExternal,macros:new Map(),imports:new Map()});
    }
    if (!existsSync(entry)) continue;
    if (entry !== lib || suppliedPackage || libraryHelpers.has(manifest)) continue;
    if (crates.has(name)) throw new SyntaxError("重複的 crate 名稱 " + name);
    crates.set(name, crate);
  }

  if (missingRoots.size) throw new SyntaxError("未知 --crate-root 目標 "+[...missingRoots].join(", "));
  if (noDefaults.size) throw new SyntaxError("未知 --no-default-features 目標 "+[...noDefaults].join(", "));
  const activePackages=activatePackages(featurePackages,featureRoots);
  // Build scripts share their package's cfg. Keep inactive owners in the
  // directory index so nested packages cannot fall back to a parent crate.
  const inactiveCfg=new Set<Set<string>>();
  if (selected.size) for (const [dir,crate] of owners) {
    if (crate.sourceRoot===root && !activePackages.has(dir)) inactiveCfg.add(crate.cfg);
  }
  // Only versions actually bound by compiler dependencies need distinct
  // specifiers. Extra registry entries must not change an existing import.
  const usedPackages=new Map<string,Set<string>>();
  for (const crate of owners.values()) if (crate.sourceRoot===root) {
    for (const dir of crate.dependencies.values()) {
      const dep=owners.get(dir),name=dep?.name;
      if (!name || !dep || !packageRoots.has(dep.sourceRoot)) continue;
      const versions=usedPackages.get(name) ?? new Set<string>();
      versions.add(dep.sourceRoot);
      usedPackages.set(name,versions);
    }
  }
  for (const pkg of cfgChanges.keys()) {
    if (crates.get(pkg)?.sourceRoot!==root) throw new SyntaxError("未知 cfg 目標 "+pkg);
  }
  for (const setup of setupTests) setup();
  for (const {entry,externs,edition} of standaloneTargets(root,targets)) {
    // Standalone files receive --cfg feature flags directly, without a
    // package feature graph. Validate the entry even on an inactive CPU.
    const cfg=new Set(flags);
    for (const rule of requestedFeatures) {
      const match=/^(.+\.rs):([\w.+-]+)$/.exec(rule);
      if (!match || resolve(root,match[1])!==entry) continue;
      cfg.add("feature="+match[2]);
      requestedFeatures.delete(rule);
    }
    const only=/^\s*\/\/@\s+only-(x86_64|aarch64)\b/m.exec(readFileSync(entry,"utf8"));
    if (only && !flags.has("target_arch="+only[1])) {
      inactiveEntries.set(entry,"獨立入口僅支援 "+only[1]);
      continue;
    }
    if (extra.has(entry)) throw new SyntaxError("入口重複 "+entry);
    const crate:Crate={name:entry.split(sep).at(-1)!.slice(0,-3).replaceAll("-","_"),entry,target:"standalone",
      sourceRoot:root,edition,cfg,dependencies:externs,external:new Set<string>(),
      macroSources,prelude,sourceRules,imports:new Map(),macros:new Map()};
    extra.set(entry,crate);
    testRoots.push(crate);
  }
  if (requestedFeatures.size) throw new SyntaxError("未知 feature 目標 "+[...requestedFeatures].join(", "));
  for (const group of targets.fragments ?? []) {
    const fragments=group.split(",").map(file=>resolve(root,file));
    if (fragments.length<2 || fragments.some(file=>!file.endsWith(".rs") || !within(root,file)) ||
        new Set(fragments).size!==fragments.length) throw new SyntaxError("需要 --fragments=前段.rs,後段.rs");
    const entry=fragments[0];
    for (const file of fragments) if (extra.has(file) || inactiveEntries.has(file) || builds.has(file))
      throw new SyntaxError("入口重複 "+file);
    const crate:Crate={name:"fragments",entry,fragments,target:"fragments",sourceRoot:root,edition:"2024",
      cfg:new Set(flags),dependencies:new Map(),external:new Set<string>(),
      macroSources,prelude,sourceRules,imports:new Map(),macros:new Map()};
    for (const file of fragments) extra.set(file,crate);
    testRoots.push(crate);
  }
  function manifestOwner(file: string) {
    if (extra.has(file)) return extra.get(file);
    if (builds.has(file)) return builds.get(file);
    for (let dir = dirname(file); dir.startsWith(root + sep) || dir === root; dir = dirname(dir)) {
      if (owners.has(dir)) return owners.get(dir);
      if (dir === root) break;
    }
  }

  // rustc_private can name a dependency that the compiler ships in the
  // sysroot. Only consider unambiguous libraries used by compiler crates.
  const privateDeps=new Map<string,Set<Crate>>();
  for (const crate of owners.values()) if (crate.sourceRoot===root) {
    for (const dir of crate.dependencies.values()) {
      const lib=owners.get(dir);
      if (!lib || !packageRoots.has(lib.sourceRoot)) continue;
      const entries=privateDeps.get(lib.name) ?? new Set<Crate>();
      entries.add(lib);
      privateDeps.set(lib.name,entries);
    }
  }
  const scopes = new Map<string, Scope>();
  const expandedModules=new WeakMap<Scope,NonNullable<SymbolDef["expansion"]>>();
  function scopeKey(crate:Crate,file:string,inline:string[]=[]) {
    return [crate.target ?? "normal",crate.lockScope ?? "",crate.name,crate.entry,file,...inline].join("::");
  }
  function scopeFor(file: string, crate: Crate, dir: string, parent?: Scope, inline: string[] = [], body?: string[], textual?:TextualMacro): Scope {
    const key=scopeKey(crate,file,inline);
    const cached = scopes.get(key);
    if (cached) return cached;
    const scope: Scope = {file, crate, noPrelude:parent?.noPrelude, noImplicitPrelude:parent?.noImplicitPrelude, typePrelude:parent?.typePrelude, dir, parent, inline, uses: [], modules: [], names: new Map(), children: new Map(), locals: [], localTypes:new WeakMap(), localModules:[], inputs:new Map(), calls:[], rules:new Map(), localMacros:new Map(), qualified: new Set(), references: new Set()};
    scope.textual=textual;
    if (body) scan(scope,body,child);
    else {
      const parts=!parent && crate.fragments ? crate.fragments : [file];
      for (const part of parts) {
        const tokens=configure(rustTokens(readFileSync(part,"utf8")),crate.cfg,true,true);
        const configured=includes(part,tokens,crate.cfg,true,crate.sourceRoot);
        scan(scope,configured,child);
        if (parts.length===1 && crate.sourceRoot===root) scope.factoryImpl=factoryModule(configured);
      }
    }
    for (const [n,mod] of scope.localModules.entries()) {
      // Different functions can each have their own `mod inner`. Their
      // parent for super:: is this module, not a synthetic block module.
      mod.scope=scopeFor(file,crate,join(dir,mod.name),scope,[...inline,"#"+n,mod.name],mod.body,mod.textual);
    }
    scopes.set(key, scope);
    return scope;
  }
  function rootScope(crate: Crate): Scope {
    if (inactiveCfg.has(crate.cfg)) throw new SyntaxError("不在所選 crate 的依賴中 "+crate.name);
    return scopeFor(crate.entry, crate, dirname(crate.entry));
  }
  function innerMacroUse(tokens:string[]) {
    for (let i=0;tokens[i]==="#" && tokens[i+1]==="!" && tokens[i+2]==="[";i=groupEnd(tokens,i+2)) {
      if (tokens[i+3]==="macro_use") return true;
    }
    return false;
  }
  function child(scope: Scope, name: string,innerOnly=false): Scope | undefined {
    const decl = scope.modules.find(m => m.name === name);
    if (!decl) return;
    if (scope.children.has(name)) return scope.children.get(name);
    if ( scope.modules.filter(m => m.name === name).length > 1) {
      throw new SyntaxError("重複模組 " + name);
    }
    const base=decl.includeDir ?? scope.dir;
    const stem = join(base, name);
    if (decl.body) {
      if (innerOnly && !innerMacroUse(decl.body)) return;
      const dir = decl.path ? resolve(base, decl.path) : stem;
      const sub = scopeFor(scope.file,scope.crate,dir,scope,[...scope.inline,name],decl.body,scope.moduleMacros?.get(name));
      const expansion=expandedModules.get(scope);
      if (expansion) markExpansion(sub,expansion);
      scope.children.set(name, sub);
      return sub;
    }
    const files = decl.path !== undefined ? [resolve(decl.includeDir ?? (scope.inline.length ? scope.dir : dirname(scope.file)), decl.path)]
      : [stem + ".rs", join(stem, "mod.rs")];
    const found = files.filter(file => within(scope.crate.sourceRoot,file));
    if (innerOnly) {
      if (found.length!==1) return;
      const text=readFileSync(found[0],"utf8");
      if (!text.includes("macro_use") || !innerMacroUse(configure(rustTokens(text),scope.crate.cfg,true))) return;
    }
    if (found.length !== 1) throw new SyntaxError("模組檔不存在或不唯一 " + name);
    for (let s: Scope | undefined = scope; s; s=s.parent) {
      if (s.file === found[0]) throw new SyntaxError("循環 mod 宣告 " + name);
    }
    const sub = scopeFor(found[0], scope.crate, decl.path ? dirname(found[0]) : stem, scope,[],undefined,scope.moduleMacros?.get(name));
    if (sub.parent !== scope) throw new SyntaxError("同一來源對應多個模組 " + name);
    scope.children.set(name, sub);
    return sub;
  }
  // A test root has its own cfg, dev dependencies and crate:: namespace.
  // A mirrored output file can represent only one of those contexts.
  const entryPath=targets.testEntry && resolve(root,targets.testEntry);
  const preferred=entryPath ? testRoots.find(t=>
    (t.target==="unit" || t.target==="integration") && t.entry===entryPath) : undefined;
  if (entryPath && !preferred) throw new SyntaxError(inactiveEntries.get(entryPath) ??
    "找不到已啟用的測試入口 "+targets.testEntry);
  const units=new Map(testRoots.filter(t=>t.target==="unit").map(t=>[t.entry,t]));
  const secondary=testRoots.filter(t=>t.target==="integration" || t.target==="standalone" || t.target==="fragments");
  const memberships=new Map<string,Set<Crate>>();
  function visitTarget(crate:Crate,record:(scope:Scope)=>void) {
    const seen=new Set<Scope>();
    function visit(scope:Scope) {
      if (seen.has(scope)) return;
      seen.add(scope);
      record(scope);
      for (const decl of scope.modules) {
        try { visit(child(scope,decl.name)!); }
        catch (e) {
          // An invalid sibling is diagnosed when that module is resolved.
          if (!(e instanceof SyntaxError)) throw e;
        }
      }
    }
    try { visit(rootScope(crate)); }
    catch (e) {
      // A broken auxiliary crate must not prevent unrelated files loading.
      // locate() reports the original failure for its own root.
      if (!(e instanceof SyntaxError)) throw e;
    }
  }
  const indexedTargets=new Set<Crate>();
  function indexTarget(crate:Crate) {
    if (indexedTargets.has(crate) || !existsSync(crate.entry)) return;
    indexedTargets.add(crate);
    visitTarget(crate,scope=>{
      const set=memberships.get(scope.file) ?? new Set<Crate>();
      set.add(crate);
      memberships.set(scope.file,set);
    });
  }
  function owner(file:string) {
    const inactive=inactiveEntries.get(file);
    if (inactive) throw new SyntaxError(inactive);
    const normal=manifestOwner(file);
    if (normal && inactiveCfg.has(normal.cfg)) throw new SyntaxError("不在所選 crate 的依賴中 "+normal.name);
    if (!testRoots.length || normal?.target || builds.has(file)) return normal;
    // Auditing visits each target independently. Only translation needs to
    // assign one owner to each physical file, including #[path] children.
    while (secondary.length) indexTarget(secondary.pop()!);
    if (preferred) indexTarget(preferred);
    const unit=normal && units.get(normal.entry);
    if (unit) indexTarget(unit);
    const choices=memberships.get(file);
    if (!choices?.size) return normal;
    if (preferred && choices.has(preferred)) return preferred;
    if (normal) {
      indexTarget(normal);
      if (choices.has(normal)) return normal;
    }
    if (choices.size===1) return choices.values().next().value;
    throw new SyntaxError("檔案屬於多個測試入口，請指定 --test-entry="+
      [...choices].map(c=>relative(root,c.entry)).sort().join(" 或 "));
  }
  function locate(file: string) {
    const crate = owner(file);
    if (!crate || !existsSync(crate.entry)) throw new SyntaxError("沒有 crate 入口 " + file);
    const start = rootScope(crate);
    if (crate.fragments?.includes(file)) return start;
    const location=scopeKey(crate,file);
    if (!scopes.has(location)) {
      const visited = new Set<Scope>();
      function visit(scope: Scope) {
        if (visited.has(scope)) return;
        visited.add(scope);
        for (const decl of scope.modules) {
          const sub = child(scope, decl.name)!;
          if (sub.file === file) return;
          visit(sub);
          if (scopes.has(location)) return;
        }
      }
      visit(start);
    }
    const result = scopes.get(location);
    if (!result) throw new SyntaxError("未由 mod 宣告 " + file);
    return result;
  }

  function moduleRef(scope: Scope): Resolved {
    const owner = scope.parent ?? scope;
    const decl = scope.parent?.modules.find(m => owner.children.get(m.name) === scope);
    const name = decl?.name ?? scope.crate.name;
    const vis = decl?.vis ?? "pub";
    return {def:{name, kind:"mod", owner, vis, module:scope, inferred:scope.inferred, expansion:expandedModules.get(scope)}, name, via:owner, vis};
  }
  function reference(def: SymbolDef): Resolved {
    return {def, via:def.owner, vis:def.vis, name:def.name};
  }
  // A glob may see an item that is private to an ancestor. Keep that
  // original visibility when the glob requests a wider scope.
  function restrictedGlob(scope:Scope,vis:Visibility,item:Resolved) {
    const limit=ancestor(scope,vis);
    return limit ? !visible(item,limit) : item.vis!=="pub";
  }
  function rebind(scope: Scope, local: string, vis: Visibility, item: Resolved): Resolved {
    const limit = ancestor(scope, vis);
    if (limit ? !visible(item, limit) : item.vis !== "pub") {
      throw new SyntaxError("匯出超過原始可見性 " + local);
    }
    // Preserve public module aliases through path traversal. Keep the
    // definition and visibility attached to the actual Rust declaration.
    const route=item.def.module && vis==="pub" ? rustPath(scope,local) : undefined;
    return {def:item.def, via:scope, name:local, vis,route,variant:item.variant};
  }

  // As in rustc_resolve, two globs of the same definition contribute
  // their maximum effective visibility. Both limits enclose the importer,
  // so they are ordered even when the routes have different owners.
  function globBinding(scope:Scope,name:string,vis:Visibility,item:Resolved) {
    return restrictedGlob(scope,vis,item) ? item : rebind(scope,name,vis,item);
  }
  function widerBinding(previous:Resolved,next:Resolved) {
    const limit=ancestor(next.via,next.vis);
    return limit ? !visible(previous,limit) : previous.vis!=="pub";
  }

  // #[macro_export] makes a nested declaration visible at the crate root.
  // Discover those definitions on demand even before a whole-tree audit.
  const indexed = new Set<Crate>();
  function indexMacros(crate:Crate) {
    if (indexed.has(crate)) return;
    indexed.add(crate);
    function visit(scope:Scope) {
      for (const mod of scope.modules) visit(child(scope,mod.name)!);
    }
    visit(rootScope(crate));
  }

  // Follow explicit package dependencies for macro-generated declarations.
  // Guard against recursive package lookups while scanning the provider.
  const loadingRules=new Set<Crate>();
  function sourceRules(crate:Crate,path:string[],implicit=false) {
    if (path.length<2) return;
    const [alias,...parts]=path;
    if (!implicit || crate.prelude.has(path.join("::"))) {
      const supplied=crate.macroSources.get(alias)?.get(parts.join("::"));
      if (supplied) return {origin:alias,rules:supplied};
      if (implicit) return;
    }
    if (crate.sourceRoot!==root && (implicit || !packageRoots.has(crate.sourceRoot))) return;
    const dir=implicit ? undefined : crate.dependencies.get(alias);
    const origin=macroOrigins.get(alias) ?? (dir ? owners.get(dir) : sysroot.get(alias));
    if (!origin || origin.sourceRoot===root || loadingRules.has(origin) || origin===crate) return;
    loadingRules.add(origin);
    try {
      const rules=exportedRules(origin,parts,implicit,crate.edition);
      return rules && {origin:macroOrigin(origin,crate),rules};
    } finally { loadingRules.delete(origin); }
  }
  function exportedRules(origin:Crate,parts:string[],implicit:boolean,editionName:string) {
    const base=rootScope(origin);
    const name=parts.at(-1)!;
    if (implicit) {
      if (!origin.macros.has(name)) return;
      const prelude=child(base,"prelude");
      const edition=prelude && child(prelude,"rust_"+editionName);
      if (!edition || lookup(edition,name,new Set())?.def!==origin.macros.get(name)) return;
    }
    let item=lookup(base,parts[0],new Set());
    for (const next of parts.slice(1)) {
      if (!item?.def.module || item.vis!=="pub") return;
      item=lookup(item.def.module,next,new Set());
    }
    const macro=item?.def.companionMacro ?? item?.def;
    if (macro?.kind==="macro" && macro.vis==="pub" && item?.vis==="pub" && macro.owner.crate===origin) {
      return macro.macroRules ?? macro.owner.rules.get(macro.name);
    }
  }

  const published=publishedIndex(targets.published ?? [],targets.sharedOutputs ?? []);
  // A supplied OUT_DIR takes precedence over static generator evidence.
  function buildItems(scope:Scope,filename:string) {
    const crate=scope.crate;
    const dir=outDirs.get(packageRoots.get(crate.sourceRoot) ?? crate.name);
    if (dir) {
      const file=resolve(dir,filename);
      if (!within(resolve(dir),file)) throw new SyntaxError("找不到生成檔 "+filename);
      const tokens=configure(rustTokens(readFileSync(file,"utf8")),crate.cfg,true);
      const existing=new Set(scope.names.keys());
      scan(scope,tokens,child);
      for (const [name,item] of scope.names) if (!existing.has(name) && !item.generated) {
        item.generated=filename;
        item.generatedFile=file;
      }
      return;
    }
    const generator=generators.get(crate);
    if (!generator) return;
    const build=configure(rustTokens(readFileSync(generator.file,"utf8")),crate.cfg,true);
    for (const [alias,path] of generator.deps) {
      const provider=owners.get(path);
      if (!provider || !build.includes(alias)) continue;
      const read=(file:string)=>configure(rustTokens(readFileSync(file,"utf8")),provider.cfg,true);
      const entry=read(provider.entry);
      if (!entry.includes(JSON.stringify(filename))) continue;
      const items=generatedItems(build,alias,entry,name=>{
        const file=join(dirname(provider.entry),name+".rs");
        if (within(provider.sourceRoot,file)) return read(file);
      },filename);
      for (const {name,kind,origin} of items) if (!scope.names.has(name)) {
        const id=packageRoots.get(crate.sourceRoot);
        const proof=id && published(id+"/"+filename,rustPath(scope,name),kind,crate.cfg);
        if (proof===null) continue;
        if (proof) {
          scan(scope,proof.tokens,child);
          const def=scope.names.get(name);
          if (!def || def.kind!==kind || def.vis!=="pub") throw new SyntaxError("無法驗證生成宣告 "+name);
          def.generated=filename;
          def.published={detail:proof.detail,shared:proof.shared};
        } else scope.names.set(name,{owner:scope,name,kind,vis:"pub",inferred:"build.rs -> "+origin});
      }
    }
  }

  // Unlike textual macro_rules, macro_use extern crate feeds a crate-wide
  // prelude. The declaration may follow the invocation (rustc_resolve/ident.rs).
  function importedMacro(scope:Scope,name:string) {
    if (scope.noImplicitPrelude && scope.crate.edition!=="2015") return;
    let base=scope;
    while (base.parent) base=base.parent;
    for (const {crate:origin,only} of base.macroImports ?? []) {
      if (only && !only.includes(name)) continue;
      const binding=sourceRules(scope.crate,[origin,name]);
      if (binding) return {...binding,alias:origin};
    }
  }

  function macroPath(scope:Scope,path:string[],seen:Set<string>) {
    if (!path.length) return;
    const provider=path.length===1 ? scope : follow(scope,path.slice(0,-1),seen,false,true)?.def.module;
    const item=provider && lookup(provider,path.at(-1)!,seen,"macro");
    if (item && visible(item,scope)) return item;
  }

  // Expand after scanning imports, as a use alias may follow the invocation.
  type QuoteCall={macro:SymbolDef;args:string[];tokens:string[];frames?:Use[][]};
  const quoteCalls=new WeakMap<Scope,QuoteCall[]>();
  function expandDeclarations(scope:Scope,seen:Set<string>) {
    const calls=scope.calls;
    if (!calls.length) return;
    scope.calls=[];
    for (const {path,args,impl,flagSource,textual} of calls) {
      if (path.length===1 && path[0]==="include") {
        const filename=outFilename(args);
        if (filename) buildItems(scope,filename);
        continue;
      }
      const local=path.length===1 ? scope.names.get(path[0]) : undefined;
      if (local?.callback) {
        expandCallback(scope,local,args,seen);
        continue;
      }
      // In-scope textual macros were already handled by scan, even when
      // their bodies emit no items. A later macro_rules cannot hide this call.
      const declared=local?.companionMacro ?? (local?.kind==="macro" ? local : undefined);
      let def=declared ? reference(declared) : undefined;
      // A named type/value import may precede a same-named macro import.
      // Resolve the macro namespace before consulting the macro-use prelude.
      if (!def && (path.length>1 || scope.uses.some(u=>u.glob || u.local===path[0])))
        def=macroPath(scope,path,seen);
      if (!def && path.length===1) {
        const imported=importedMacro(scope,path[0]);
        if (!imported && scope.typePrelude===false) continue;
        const binding=imported ?? sourceRules(scope.crate,[scope.typePrelude || "std",path[0]],true);
        const expanded=binding && expandImports(binding.rules,args,binding.origin);
        if (expanded) {
          scan(scope,configure(expanded,scope.crate.cfg,true),child,1);
          if (flagSource && imported) recordFlags(scope,[imported.alias,path[0]],args,flagSource);
        }
      }
      if (!def || def.def.kind!=="macro" || !visible(def,scope)) continue;
      if (def.def.callback) {
        expandCallback(scope,def.def,args,seen);
        continue;
      }
      if (def.def.proc?.delegate && def.def.proc.attribute===!!impl) {
        const info=procInfo(def.def);
        const literals=new Map<string,Map<string,string>>();
        const bases=new Map<string,string>();
        const tokens=info && tryTemplate(()=>impl
          ? info.trait?.(args,impl)
          : info.expand?.(args) ?? symbolTokens(info.source,info.sections,args,macroEnv,literals,bases));
        if (bases.size) scope.symbolBases=bases;
        if (tokens) {
          const origin=def.def.owner.crate.name+"::"+def.def.name;
          const expansion={origin,tokens};
          if (!impl) {
            const list=quoteCalls.get(scope) ?? [];
            list.push({macro:def.def,args,tokens});
            quoteCalls.set(scope,list);
          }
          if (origin==="rustc_index_macros::newtype_index") indexInputs.set(expansion,JSON.stringify([path,args]));
          const previous=new Set(scope.names.keys());
          const count=scope.modules.length;
          const input=procInput(path,!!impl,args);
          if (input) for (const key of [input.name,...input.constants]) scope.inputs.delete(key);
          // The original impl was already visited for local imports. Only
          // index the new trait once, keeping the whole expansion for inspection.
          const declarations=impl ? tokens.slice(0,itemEnd(tokens,0)) : tokens;
          scan(scope,configure(declarations,scope.crate.cfg,true),child);
          for (const [key,item] of scope.names) if (!previous.has(key)) item.expansion=expansion;
          for (const mod of scope.modules.slice(count)) {
            const sub=child(scope,mod.name)!;
            markExpansion(sub,expansion);
            sub.symbolValues=literals.get(mod.name);
          }
          continue;
        }
        if (impl) continue;
        const callback=info?.callback;
        for (const {label,module,vis} of info?.sections ?? []) {
          const names=sectionNames(args,label);
          if (!names.length || scope.modules.some(m=>m.name===module)) continue;
          scope.modules.push({name:module,vis,body:[]});
          const sub=child(scope,module)!;
          sub.symbolValues=literals.get(module);
          sub.inferred=def.def.owner.crate.name+"::"+def.def.name;
          for (const name of names) sub.names.set(name,{owner:sub,name,kind:"const",vis:"pub",inferred:sub.inferred});
        }
        if (callback && !scope.names.has(callback.name)) {
          const callbackArgs=tryTemplate(()=>queryArguments(info.source,info.fn,args,callback.groups));
          if (callbackArgs && callback.imports.length) {
            const list=quoteCalls.get(scope) ?? [];
            list.push({macro:def.def,args,tokens:callback.imports});
            quoteCalls.set(scope,list);
            scan(scope,configure(callback.imports,scope.crate.cfg,true),child);
          }
          scope.names.set(callback.name,{owner:scope,name:callback.name,vis:callback.vis,kind:"macro",
            inferred:def.def.owner.crate.name+"::"+def.def.name,callback:callback.groups,
            callbackArgs});
        }
        continue;
      }
      expandMacroItems(scope,def.def,args,seen,1,textual);
    }
  }

  function macroOrigin(origin:Crate,caller:Crate) {
    if (origin===caller) return "crate";
    const token="$crate:"+(packageRoots.get(origin.sourceRoot) ?? origin.name)+(origin.lockScope===undefined ? "" : "@"+origin.lockScope);
    macroOrigins.set(token,origin);
    return token;
  }

  function expandMacroItems(scope:Scope,def:SymbolDef,args:string[],seen:Set<string>,depth:number,textual?:TextualMacro) {
    if (depth>128) throw new SyntaxError("巨集展開過深");
    const rules=def.macroRules ?? def.owner.rules.get(def.name);
    if (!rules) return;
    const origin=macroOrigin(def.owner.crate,scope.crate);
    const expanded=expandImports(rules,args,origin);
    if (!expanded) return;
    recordItemReplay(rules,{scope,args,tokens:expanded,depth,origin,textual});
    const body=configure(expanded,scope.crate.cfg,true);
    // Only follow complete item invocations rooted at the defining crate.
    // Never scan the arguments or an impl body as module declarations.
    for (let cursor=0;cursor<body.length;) {
      if (body[cursor]==="#" && body[cursor+1]==="[") { cursor=groupEnd(body,cursor+1); continue; }
      const start=visibility(body,cursor).end;
      const end=itemEnd(body,start);
      if (end<=cursor) break;
      if (body[start]==="crate" || body[start]?.startsWith("$crate:")) {
        let last=start;
        while (body[last+1]==="::") last+=2;
        if (last>start && body[last+1]==="!" && ["(","[","{"].includes(body[last+2])) {
          const path=body.slice(start,last+1).filter(t=>t!=="::");
          const helper=macroPath(scope,path,seen);
          if (helper) {
            expandMacroItems(scope,helper.def,body.slice(last+3,groupEnd(body,last+2)-1),seen,depth+1,textual);
          }
        }
      } else if (body[start]==="impl") {
        indexImpl(scope,body,start,end,true);
        scanLocals(scope,body,start,end,[],scope.textual,depth);
      } else if ((body[start]==="extern" && body[start+1]==="crate") ||
          (body[start+1]==="!" && scope.rules.has(body[start])) ||
          ["type","struct","enum","trait","union","const","static","fn","use"].includes(body[start])) {
        scan(scope,body.slice(cursor,end),child,depth);
      }
      cursor=end;
    }
  }

  let builtinKinds:ReturnType<typeof builtinMacroKinds>|undefined;
  function builtinKind(def:SymbolDef) {
    if (!def.builtinMacro || def.owner.crate!==sysroot.get("core")) return;
    const registry=crates.get("rustc_builtin_macros");
    if (!registry || registry.sourceRoot!==root) return;
    builtinKinds ??= builtinMacroKinds(configure(rustTokens(readFileSync(registry.entry,"utf8")),registry.cfg,true));
    return builtinKinds.get(def.name);
  }

  function preludeMacro(scope:Scope,name:string,standard:boolean) {
    let root=scope;
    while (root.parent) root=root.parent;
    if (!scope.noImplicitPrelude || scope.crate.edition==="2015") {
      for (const {crate,only} of root.macroImports ?? []) {
        if (only && !only.includes(name)) continue;
        // The extern declaration identifies the supplying crate, even
        // when renamed or shadowed by a module at the invocation site.
        const provider=follow(root,["",crate],new Set(),true)?.def.module;
        const item=provider && lookup(provider,name,new Set(),"macro");
        if (item?.vis==="pub") return item.def;
      }
    }
    if (!standard || scope.noImplicitPrelude) return;
    if (scope.crate.explicitPrelude) {
      const source=explicitPrelude(scope)?.def.module;
      const item=source && lookup(source,name,new Set(),"macro");
      return item && visible(item,scope) ? item.def : undefined;
    }
    if (scope.typePrelude===false) return;
    const library=sysroot.get(scope.typePrelude || "std");
    const prelude=library && child(rootScope(library),"prelude");
    const edition=prelude && child(prelude,"rust_"+scope.crate.edition);
    const item=edition && lookup(edition,name,new Set(),"macro");
    if (item?.vis==="pub") return item.def;
  }

  // Resolve the final segment in the macro namespace, even when the
  // spelling also denotes a function or a type in this block.
  function scopedMacro(scope:Scope,path:string[],frames:Use[][]) {
    if (!frames.length) return macroPath(scope,path,new Set())?.def;
    const cache=new Map<Use,BlockSources>();
    const name=path.at(-1)!;
    if (path.length>1) {
      const prefix=path.slice(0,-1);
      const base=imported(scope,{path:prefix,local:"",glob:false,vis:""},frames,cache,true);
      const item=base?.def.module && lookup(base.def.module,name,new Set(),"macro");
      if (item && visible(item,scope)) return item.def;
      return;
    }
    for (let i=0;i<frames.length;i++) {
      const outer=frames.slice(i);
      for (const glob of [false,true]) {
        let selected:SymbolDef|undefined;
        for (const u of frames[i]) {
          if (u.glob!==glob || u.selfImport || u.extern || !glob && u.local!==name) continue;
          const base=imported(scope,u,outer,cache);
          if (!base || !visible(base,scope)) continue;
          const macro=glob ? base.def.module && lookup(base.def.module,name,new Set(),"macro")
            : base.def.kind==="macro" ? base : companionImport(scope,u,base);
          if (!macro || !visible(macro,scope)) continue;
          if (selected && (!glob || selected!==macro.def))
            throw new BindingConflict((glob ? "萬用匯入名稱衝突 " : "重複名稱 ")+name);
          selected=macro.def;
        }
        if (selected) return selected;
      }
    }
    return macroPath(scope,path,new Set())?.def;
  }

  // An expression macro can add imports to its own block. Keep the
  // caller's enclosing frames and never install these as module imports.
  function expandBlockCalls(scope:Scope) {
    const calls=scope.blockCalls;
    if (!calls) return;
    let root=scope;
    while (root.parent) root=root.parent;
    // scanLocals appends nested invocations to the same work list.
    for (const call of calls) {
      let {path,args}=call;
      let binding=path.length===1 ? call.textual : undefined;
      while (binding && binding.name!==path[0]) binding=binding.previous;
      for (let depth=call.depth; ;depth++) {
        if (depth>=128) throw new SyntaxError("巨集展開過深");
        const local=depth===call.depth && call.frames.some(frame=>frame.some(u=>u.glob || u.local===path[0]));
        const nested=args.includes("!") || args.includes("use");
        // A macro_use crate can introduce block imports even when the
        // invocation arguments themselves contain no use or nested macro.
        const implicit=path.length===1 && !binding && (nested || !!root.macroImports?.length);
        // Named macros are module items and need no use in their own module.
        if (!implicit && !local && !binding && path.length===1) {
          const item=scope.names.get(path[0]);
          if (item?.kind!=="macro" && !item?.companionMacro && !scope.uses.some(u=>u.glob || u.local===path[0])) break;
        }
        const def=binding ? undefined : scopedMacro(scope,path,local ? call.frames : []) ??
          (implicit ? preludeMacro(scope,path[0],nested) : undefined);
        if (def?.proc?.delegate && !def.proc.attribute) {
          const tokens=procInfo(def)?.expand?.(args);
          if (tokens) {
            const list=quoteCalls.get(scope) ?? [];
            list.push({macro:def,args,tokens,frames:call.frames});
            quoteCalls.set(scope,list);
            const body=configure(tokens,scope.crate.cfg,true);
            scanLocals(scope,body,0,body.length,[...call.frames],call.textual,depth+1);
            for (const type of expandedBlockTypes(body))
              recordLocalType(scope,call.frames[0],type.name,type.kind,type.variants,type.methods,type.impls);
            break;
          }
        }
        const core=def && def.owner.crate===sysroot.get("core") && nested;
        if (core && def?.builtinMacro && def.name==="assert") {
          // The compiler evaluates the condition and formatting arguments.
          // The library declaration only contains an empty placeholder.
          scanLocals(scope,args,0,args.length,[[],...call.frames],call.textual,depth+1);
          break;
        }
        const rules=binding?.def?.expressionRules ?? binding?.rules ?? def?.expressionRules ?? def?.macroRules ?? def?.owner.rules.get(def.name);
        if (!rules) break;
        const projected=def && rules.some(r=>definingTrait(r.expansion));
        const forwarded=def && rules.some(({expansion:t})=>t.some((v,i)=>v==="$" && definingMacroCall(t,i)));
        const scanBody=core || projected || blockRules(rules,args,binding,call.textual);
        const absolute=(def ?? binding?.def) && rules.some(r=>hasAbsolutePath(r.expansion));
        if (!scanBody && !forwarded && !absolute) break;
        const origin=def ? macroOrigin(def.owner.crate,scope.crate) : "crate";
        const expanded=expandImports(rules,args,origin);
        if (!expanded) break;
        const callback=def ?? binding?.def;
        const imports=expanded.includes("use") && rules.some(r=>r.expansion.includes("use"));
        if (callback && (imports || absolute || expanded.includes(origin) && (projected && expanded.includes("as") || forwarded && expanded.includes("!"))))
          recordMacroCall({scope,callback,args,tokens:expanded,frames:call.frames,nested:depth>0});
        if (!scanBody) break;
        if ((expanded[0]==="{" && groupEnd(expanded,0)===expanded.length) || functionItem(expanded)) {
          const body=configure(expanded,scope.crate.cfg,true);
          scanLocals(scope,body,0,body.length,[...call.frames],call.textual,depth+1);
          break;
        }
        if (expanded[0]!==origin || expanded[1]!=="::") {
          if ((binding || core) && (expanded.includes("!") || expanded.includes("use"))) {
            const body=configure(expanded,scope.crate.cfg,true);
            scanLocals(scope,body,0,body.length,[[],...call.frames],call.textual,depth+1);
          }
          break;
        }
        let last=2;
        while (expanded[last+1]==="::") last+=2;
        if (expanded[last+1]!=="!" || !["(","[","{"].includes(expanded[last+2])) break;
        const after=groupEnd(expanded,last+2);
        // A delegated macro can be the receiver of a method call.
        if (after!==expanded.length && expanded[after]!==".") break;
        path=expanded.slice(0,last+1).filter(t=>t!=="::");
        args=expanded.slice(last+3,after-1);
        binding=undefined;
      }
    }
    scope.blockCalls=undefined;
  }

  function markExpansion(scope:Scope,expansion:NonNullable<SymbolDef["expansion"]>) {
    expandedModules.set(scope,expansion);
    for (const item of scope.names.values()) item.expansion=expansion;
  }
  type CallbackCall={scope:Scope;callback:SymbolDef;nested?:boolean;producer?:SymbolDef;args:string[];tokens:string[];frames?:Use[][]};
  const callbackCalls=new WeakMap<Crate,CallbackCall[]>();
  function recordMacroCall(call:CallbackCall) {
    const owner=call.callback.owner.crate;
    const calls=callbackCalls.get(owner) ?? [];
    calls.push(call);
    callbackCalls.set(owner,calls);
  }
  const callbackTargets=new Set<Crate>();
  const blockTargets=new Set<Crate>();
  function expandCallback(scope:Scope,producer:SymbolDef,args:string[],seen:Set<string>) {
    if (!producer.callback || args.length!==2 || args[1]!=="!") return;
    const callback=scope.localMacros.get(args[0]) ?? follow(scope,[args[0]],seen)?.def;
    if (callback?.kind!=="macro") return;
    const rules=callback.owner.rules.get(callback.name);
    if (rules?.length!==1) return;
    if (producer.callbackArgs) {
      const tokens=expandImports(rules,producer.callbackArgs,macroOrigin(callback.owner.crate,scope.crate));
      if (tokens) {
        recordMacroCall({scope,callback,producer,args:producer.callbackArgs,tokens});
        const expansion={origin:producer.inferred+" -> "+producer.name+" -> "+callback.name,tokens};
        const existing=new Set(scope.names.keys());
        const oldMacros=new Set(scope.localMacros.keys());
        const count=scope.modules.length;
        scan(scope,configure(tokens,scope.crate.cfg,true),child);
        for (const [name,item] of scope.names) if (!existing.has(name)) item.expansion=expansion;
        for (const [name,item] of scope.localMacros) if (!oldMacros.has(name)) item.expansion=expansion;
        for (const mod of scope.modules.slice(count)) markExpansion(child(scope,mod.name)!,expansion);
        return;
      }
    }
    const {pattern,expansion}=rules[0];
    for (const item of callbackItems(producer.callback,pattern,expansion)) {
      if (scope.names.has(item.name)) continue;
      scope.names.set(item.name,{...item,owner:scope,
        inferred:producer.inferred+" -> "+producer.name+" -> "+callback.name});
    }
  }
  function analyzeProc(source:string[],fn:string,attribute:boolean) {
    return {
      source, fn,
      trait:attribute ? traitExpander(source,fn) : undefined,
      expand:attribute ? undefined : quoteExpander(source,fn),
      sections:procSections(source,fn),
      shape:procShape(source,fn),
      callback:procCallback(source,fn),
    };
  }
  const analyses = new Map<SymbolDef,ReturnType<typeof analyzeProc>>();
  function procInfo(macro:SymbolDef) {
    if (!macro.proc?.delegate) return;
    const cached=analyses.get(macro);
    if (cached) return cached;
    const {module,fn}=macro.proc.delegate;
    const source=child(macro.owner,module);
    const tokens=source && !source.inline.length && source.names.get(fn)?.kind==="fn" ?
      configure(rustTokens(readFileSync(source.file,"utf8")),source.crate.cfg,true) : [];
    const info=analyzeProc(tokens,fn,macro.proc.attribute);
    analyses.set(macro,info);
    return info;
  }
  function inferred(scope:Scope,name:string,seen:Set<string>):SymbolDef|undefined {
    const input=scope.inputs.get(name);
    if (!input) return;
    const macro=follow(scope,input.path,seen)?.def;
    if (!macro?.proc?.delegate || macro.proc.attribute!==input.attribute) return;
    const shape=procInfo(macro)?.shape;
    if (shape?.kind!==input.kind || (name!==input.name && !shape.constants)) return;
    return {owner:scope,vis:input.vis,name,kind:name===input.name?input.kind:"const",
      inferred:macro.owner.crate.name+"::"+macro.name};
  }
  // Prefer explicit bindings over globs. A visited pair cuts off cycles.
  const known = new Map<string, Resolved>();
  // A back edge cuts off one route. Results inside the cycle may still
  // lack a wider reexport or a conflicting definition from that route.
  const pendingRoutes=new WeakMap<Set<string>,Set<string>>();
  function deferRoute(path:Set<string>,key:string) {
    let pending=pendingRoutes.get(path);
    if (!pending) pendingRoutes.set(path,pending=new Set());
    pending.add(key);
  }
  // A set of sibling glob imports can depend on each other's prefixes.
  // Share provisional module paths within one traversal only. Recheck
  // every reused prefix with its own back edges open before caching it.
  type PrefixRoute={scope:Scope;name:string;item:Resolved};
  type PrefixPass={routes:Map<string,PrefixRoute>;used:boolean};
  const prefixPasses=new WeakMap<Set<string>,PrefixPass>();
  function verifyPrefixes(pass:PrefixPass) {
    // A public path can widen several downstream reexports. Keep checking
    // until a complete pass finds no wider visibility or new prefix.
    let changed:boolean;
    do {
      changed=false;
      const count=pass.routes.size;
      for (const [key,route] of pass.routes) {
        const path=new Set([key]);
        prefixPasses.set(path,pass);
        const verified=lookupName(route.scope,route.name,path,true);
        if (!verified || !sameBinding(verified,route.item)) throw new BindingConflict("萬用匯入名稱衝突 "+route.name);
        if (widerBinding(route.item,verified)) {
          route.item=verified;
          changed=true;
        }
      }
      if (count!==pass.routes.size) changed=true;
    } while (changed);
    for (const [key,route] of pass.routes) known.set(key,route.item);
  }
  function lookup(scope: Scope, name: string, seen: Set<string>,prefix:boolean|"macro"=false): Resolved | undefined {
    const key=scopeKey(scope.crate,scope.file,scope.inline)+"::"+name+(prefix==="macro" ? "!" : prefix ? "::*" : "");
    if (seen.has(key)) {
      deferRoute(seen,key);
      return;
    }
    // A pending invocation may need this very macro to introduce imports.
    // Drain it before marking the macro lookup as a recursive path.
    if (prefix==="macro") expandDeclarations(scope,seen);
    const prior = known.get(key);
    if (prior) return prior;
    const parent=prefixPasses.get(seen);
    const hint=prefix===true && parent?.routes.get(key);
    if (parent && hint) {
      parent.used=true;
      return hint.item;
    }
    const pass=parent ?? {routes:new Map<string,PrefixRoute>(),used:false};
    const next = new Set(seen).add(key);
    prefixPasses.set(next,pass);
    const result = prefix==="macro" ? lookupMacro(scope,name,next) : lookupName(scope,name,next,prefix);
    const pending=pendingRoutes.get(next);
    pending?.delete(key);
    if (pending?.size) {
      for (const ancestor of pending) deferRoute(seen,ancestor);
      if (prefix===true && result?.def.module) pass.routes.set(key,{scope,name,item:result});
    } else if (result && !pass.used) known.set(key,result);
    if (!parent && pass.used) {
      verifyPrefixes(pass);
      return lookup(scope,name,seen,prefix);
    }
    return result;
  }
  // Globs can bring in a macro alongside a function or a type of the
  // same name. Select only the macro namespace, including on reexports.
  function lookupMacro(scope:Scope,name:string,seen:Set<string>):Resolved|undefined {
    const local=scope.names.get(name);
    const direct=local?.companionMacro ?? (local?.kind==="macro" ? local : undefined);
    if (direct) return reference(direct);
    if (!scope.parent) {
      if (!scope.crate.macros.has(name) && sysroot.get(scope.crate.name)!==scope.crate)
        indexMacros(scope.crate);
      const exported=scope.crate.macros.get(name);
      if (exported) return {def:exported,via:scope,name,vis:"pub"};
    }
    let selected:Resolved|undefined;
    for (const u of scope.uses) {
      if (u.glob || u.extern || u.selfImport || u.local!==name || name==="_") continue;
      const local=scope.macroUses?.get(u);
      const owner=u.path.length===1 ? scope : follow(scope,importPath(scope,u).slice(0,-1),seen,false,true)?.def.module;
      const item=local ? reference(local) : owner && lookup(owner,u.path.at(-1)!,seen,"macro");
      if (!item || !visible(item,scope)) continue;
      if (selected) throw new SyntaxError("重複名稱 "+name);
      selected=rebind(scope,name,u.vis,item);
    }
    if (selected) return selected;
    for (const u of scope.uses) {
      if (!u.glob) continue;
      const owner=follow(scope,u.path,seen,false,true)?.def.module;
      const item=owner && lookup(owner,name,seen,"macro");
      if (!item || !visible(item,scope)) continue;
      const binding=globBinding(scope,name,u.vis,item);
      if (selected && !sameBinding(selected,binding)) throw new BindingConflict("萬用匯入名稱衝突 "+name);
      if (!selected || widerBinding(selected,binding)) selected=binding;
    }
    return selected;
  }
  type ImportNamespace="macro"|"type"|"value";
  type ImportNames=Partial<Record<ImportNamespace,Resolved>> & {conflicts?:Set<ImportNamespace>};
  function bindName(names:ImportNames,name:string,item:Resolved,mode:"named"|"self"|"glob") {
    function bind(slot:ImportNamespace) {
      const previous=names[slot];
      if (previous) {
        if (mode!=="glob") throw new SyntaxError("重複名稱 "+name);
        if (!sameBinding(previous,item)) {
          (names.conflicts??=new Set()).add(slot);
          return;
        }
        if (!widerBinding(previous,item)) return;
      }
      names[slot]=item;
    }
    if (item.def.kind==="macro") return bind("macro");
    if (mode==="self") return bind("type");
    if (!item.variant && hasTypeName(item)) {
      bind("type");
      // A unit or tuple struct also introduces a constructor.
      if (item.def.kind!=="struct" || item.def.braced) return;
    }
    bind("value");
  }
  // A glob collision is only an error when that namespace is selected.
  // Two modules named parse do not make a unique parse() ambiguous.
  function selectGlob(names:ImportNames,name:string,prefix:boolean) {
    const slot=prefix ? "type" : names.value ? "value" : names.type ? "type" : "macro";
    if (names.conflicts?.has(slot)) throw new BindingConflict("萬用匯入名稱衝突 "+name);
    return names[slot];
  }
  function externalPrefix(scope:Scope,name:string){
    const c=scope.crate;
    return c.edition!=="2015"&&(c.dependencies.has(name)||c.imports.has(name)||externAvailable(c,name));
  }
  // A same-named import must resolve the leaf at its origin. Reusing
  // the cached prefix can otherwise look for a third dep in dep::dep.
  function importPath(scope:Scope,u:Use){
    const name=u.local;
    if(u.extern||u.glob||u.selfImport||u.path.length!==2||u.path[0]!==name||u.path[1]!==name||
       !externalPrefix(scope,name)||scope.names.has(name)||child(scope,name)||
       scope.uses.filter(other=>!other.glob&&other.local===name).length!==1)return u.path;
    return ["",...u.path];
  }
  function lookupName(scope: Scope, name: string, next: Set<string>,prefix:boolean): Resolved | undefined {
    expandDeclarations(scope,next);
    const sub = child(scope, name);
    if (sub && prefix) return moduleRef(sub);
    const def = scope.names.get(name) ?? inferred(scope,name,next);
    if (!prefix && def?.companionValue) return reference(def.companionValue);
    const explicit = scope.uses.filter(u => !u.glob && u.local === name && name !== "_");
    // A direct use and a macro invocation must both see #[macro_export]
    // even when a sibling module hasn't been visited by an audit yet.
    if (!scope.parent && sysroot.get(scope.crate.name)!==scope.crate &&
        !sub && !def && !explicit.length && !scope.crate.macros.has(name)) {
      indexMacros(scope.crate);
    }
    // A public module can share its spelling with an exported macro. A
    // private helper module must not hide the public macro from consumers.
    if (!scope.parent && (!sub || moduleRef(sub).vis!=="pub") && scope.crate.macros.has(name) && !def && !explicit.length) {
      return {def:scope.crate.macros.get(name)!,via:scope,name,vis:"pub"};
    }
    if (sub && !def && !explicit.length) return moduleRef(sub);
    const valueOnly=def && ["fn","const","static"].includes(def.kind);
    if (def && !(prefix && valueOnly && explicit.length)) return reference(def);
    // A derive macro and a trait can be in scope under the same spelling.
    // Keep the macro as a fallback while looking for a type/value binding.
    const names:ImportNames={};
    for (const u of explicit) {
      const local = !prefix && scope.macroUses?.get(u);
      const item = local ? reference(local) : follow(scope,importPath(scope,u),next,u.extern,prefix || u.selfImport);
      if (!item || (u.selfImport && !hasTypeName(item))) continue;
      bindName(names,name,rebind(scope,name,u.vis,item),u.selfImport ? "self" : "named");
    }
    let macro=names.macro;
    const value=prefix ? names.type ?? names.value : names.value ?? names.type;
    if (value) return value;
    if (def) return reference(def);
    if (sub) {
      const module=moduleRef(sub);
      if (!macro || !widerBinding(module,macro)) return module;
    }
    const globs:ImportNames={};
    for (const u of scope.uses.filter(u => u.glob)) {
      const source = follow(scope, u.path, next, u.extern,true);
      if (!source || source.def.external) continue;
      const item = member(source, name, next,prefix,scope);
      if (!item || !visible(item, scope)) continue;
      const binding=globBinding(scope,name,u.vis,item);
      if (item.def.kind === "macro") {
        if (!macro || (!explicit.length && sameBinding(macro,item) && widerBinding(macro,binding))) macro=binding;
        continue;
      }
      if (prefix && !hasTypeName(item)) continue;
      bindName(globs,name,binding,"glob");
    }
    return selectGlob(globs,name,prefix) ?? macro;
  }
  // A type alias or braced struct has no constructor in the value
  // namespace. An explicit type import cannot hide an enum variant
  // brought in by a glob, even across several public reexports.
  function asValue(item:Resolved,seen=new Set<string>()):Resolved|undefined {
    if (item.variant || !(item.def.kind==="type" || item.def.braced)) return item;
    const {via:scope,name}=item;
    const key=scopeKey(scope.crate,scope.file,scope.inline)+"::"+name;
    if (seen.has(key)) return;
    const next=new Set(seen).add(key);
    for (const glob of [false,true]) {
      let candidate:Resolved|undefined;
      for (const u of scope.uses) {
        if (u.glob!==glob || u.selfImport || (!glob && u.local!==name)) continue;
        const base=follow(scope,u.path,new Set(),u.extern,glob);
        if (!base || base.def.external) continue;
        const source=glob ? member(base,name,new Set()) : base;
        const binding=source && asValue(source,next);
        if (!binding || !visible(binding,scope) || binding.def.module || binding.def.kind==="macro" ||
            (!binding.variant && ["trait","enum","union"].includes(binding.def.kind))) continue;
        if (candidate && !sameBinding(candidate,binding)) throw new SyntaxError("值名稱衝突 "+name);
        const found=glob ? globBinding(scope,name,u.vis,binding) : rebind(scope,name,u.vis,binding);
        if (!candidate || !glob || widerBinding(candidate,found)) candidate=found;
      }
      if (candidate) return candidate;
    }
  }

  function valueVariant(item:Resolved,scope:Scope) {
    if (item.def.owner.crate.sourceRoot!==root) return item;
    const value=asValue(item);
    if (!value?.variant) return item;
    if (!visible(value,scope)) throw new SyntaxError("變體不可見 "+item.name);
    return value;
  }

  // An explicit type can coexist with a value from a different glob.
  // A grouped self never imports that second namespace.
  function companionValue(scope:Scope,u:Use,item:Resolved) {
    if (u.glob || u.selfImport || u.extern || item.variant || item.name!==u.path.at(-1) ||
        !(item.def.kind==="type" || item.def.braced)) return;
    const value=asValue(item);
    if (value && visible(value,scope)) return value;
  }
  function member(item: Resolved, name: string, seen: Set<string>,prefix=false,from?:Scope): Resolved | undefined {
    if (item.def.module) {
      let result=lookup(item.def.module,name,seen,prefix);
      // A private value cannot hide its public type from another module.
      if (!prefix && from && result && !visible(result,from) &&
          item.def.module.names.get(name)?.companionValue===result.def) {
        const type=lookup(item.def.module,name,seen,true);
        if (type && visible(type,from)) result=type;
      }
      return result && item.route ? {...result,route:item.route+"::"+name} : result;
    }
    if (item.def.external) {
      return reference({...item.def, name, external:[...item.def.external,name]});
    }
    if (!item.variant && item.def.variants?.includes(name)) return {...item, variant:name, name: item.name + "." + name};
  }
  // An inherent impl can live in a sibling module. Only resolve receivers
  // for the requested function, in the crate that owns the nominal type.
  function implIndex(crate:Crate) {
    if (crate.implIndex) return crate.implIndex;
    const methods=new Map<string,Scope[]>(),factories:Scope[]=[],traitScopes:Scope[]=[];
    const traits=new Map<string,{scope:Scope;impl:NamedImpl}[]>();
    visitTarget(crate,scope=>{
      if (scope.factoryImpl) factories.push(scope);
      if (scope.namedImpls || scope.blankets || scope.constrained) traitScopes.push(scope);
      for (const impl of scope.namedImpls ?? []) {
        for (const method of impl.values.keys()) {
          const entries=traits.get(method) ?? [];
          entries.push({scope,impl});
          traits.set(method,entries);
        }
      }
      if (!scope.inherentFunctions) return;
      for (const id of scope.inherentFunctions.keys()) {
        const scopes=methods.get(id) ?? [];
        scopes.push(scope);
        methods.set(id,scopes);
      }
    });
    return crate.implIndex={methods,factories,traitScopes,traits};
  }
  function receiverType(scope:Scope,path:string[],asPrefix=false) {
    if (path.length===1) return lookup(scope,path[0],new Set(),asPrefix);
    const local=scope.crate.edition==="2015" && !["self","super","crate"].includes(path[0]);
    return follow(scope,local ? ["self",...path] : path,undefined,false,asPrefix);
  }
  function inherentFunction(from:Scope,item:Resolved,name:string,valuePath=false,
      explicit?:{args:string[][];lookup:(path:string[])=>Resolved|undefined},
      mapped?:(index:number)=>SymbolDef|undefined) {
    const {def}=item;
    if (item.variant || !["struct","enum","union"].includes(def.kind) ||
        (!def.localMethods && def.owner.names.get(def.name)!==def) || def.variants?.includes(name)) return;
    const key=def.name+"::"+name;
    let found:(Resolved & {arity:number})|undefined;
    const scopes=!def.localMethods && def.owner.crate.sourceRoot===root ? implIndex(def.owner.crate).methods.get(name) : [def.owner];
    for (const scope of scopes ?? []) {
      for (const entry of (def.localMethods ?? scope.inherentFunctions)?.get(name) ?? []) {
        if (!valuePath && (entry.hasSelf || entry.kind==="const")) continue;
        if (def.localMethods) {
          // Only same-block, unqualified impls bind to this local item.
          if (entry.path.length!==1 || entry.path[0]!==def.name || entry.pattern) continue;
        } else {
          const receiver=receiverType(scope,entry.path);
          if (receiver?.def!==def || receiver.variant || !visible(receiver,scope)) continue;
        }
        if (entry.pattern && !explicit) {
          if (!mapped || !entry.hasSelf || entry.arity!==1) continue;
          if (!entry.pattern.every((part,i)=>{
            if (part.kind==="param") return true;
            if (part.kind!=="named" || !part.args.every(a=>a.kind==="param")) return false;
            const expected=headerType(scope,part.path);
            return !!expected && !expected.variant && expected.def===mapped(i) &&
              expected.def.parameters?.length===part.args.length && visible(expected,scope);
          })) continue;
        }
        if (entry.pattern && explicit && !matchesReceiver(entry.pattern,explicit.args,(expected,actual)=>{
          const left=headerType(scope,expected),right=explicit.lookup(actual);
          return !!left && !left.variant && !right?.variant && left.def===right?.def &&
            ["struct","enum"].includes(left.def.kind) && visible(left,scope) && visible(right,from);
        },(expected,index)=>{
          // Defaults belong to the declaration, not to the calling scope.
          const params=def.explicitParameters;
          if (!params || def.lifetimes || params.length!==entry.pattern?.length) return false;
          const id=def.defaults?.get(params[index]);
          if (!id || params.includes(id)) return false;
          const left=headerType(scope,expected),right=headerType(def.owner,[id]);
          return !!left && left.def===right?.def && !left.variant && !right.variant &&
            ["struct","enum"].includes(left.def.kind) && visible(left,scope) && visible(right,def.owner);
        })) continue;
        if (found) throw new SyntaxError("關聯函式定義不明確 "+key);
        found={...reference({name,kind:entry.kind,owner:scope,vis:entry.vis}),arity:entry.arity};
      }
    }
    if (found && !visible(found,from)) throw new SyntaxError("項目不可見 "+key);
    return found;
  }
  class InvisiblePath extends SyntaxError {}
  function follow(scope: Scope, path: string[], seen = new Set<string>(), isExtern = false, asPrefix=false): Resolved | undefined {
    const parts = [...path];
    const absolute = parts[0] === "";
    if (absolute) parts.shift();
    // The prefix of `use ::self as alias` denotes the crate root only in 2015.
    if (absolute && !parts.length) {
      if (scope.crate.edition==="2015") return moduleRef(rootScope(scope.crate));
      throw new SyntaxError("不能匯入 extern prelude");
    }
    let current: Resolved | undefined;
    if (parts[0]?.startsWith("$crate:")) {
      // A compiler-generated token. Even through a re-export, $crate
      // refers to the defining crate, independent of the caller's imports.
      const origin=macroOrigins.get(parts.shift()!);
      if (!origin) return;
      current=moduleRef(rootScope(origin));
    } else if (!absolute && ["crate","self","super"].includes(parts[0])) {
      let base = scope;
      if (parts[0] === "crate") {
        base = rootScope(scope.crate);
        parts.shift();
      } else {
        if (parts[0] === "self") parts.shift();
        while (parts[0] === "super") {
          if (!base.parent) throw new SyntaxError("super 超出 crate");
          base = base.parent;
          parts.shift();
        }
      }
      current = moduleRef(base);
    } else if (!isExtern && scope.crate.edition === "2015" &&
      !(parts[0]===(rootScope(scope.crate).noPrelude ? "core" : "std") && !scope.crate.imports.has(parts[0]))) {
      current = moduleRef(rootScope(scope.crate));
    } else {
      const first = parts.shift()!;
      if (!absolute) {
        // A module and a same-named function can coexist. A path prefix
        // always uses the module, even inside a re-export of that function.
        const prefix = asPrefix || parts.length>0;
        current = lookup(scope,first,seen,prefix);
        // A value or macro does not occupy the prefix namespace. Without
        // source for a dependency, a same-named leaf in dep::{dep, Item}
        // is opaque. Keep dep::dep as a leaf, but never feed that synthetic
        // path back into its own prefix and invent dep::dep::Item.
        if (prefix && current && (current.def.kind==="macro" ||
            externalPrefix(scope,first)&&
            (!hasTypeName(current) || current.def.external?.length===2 && current.def.external[1]===first &&
              current.def.external[0]===(scope.crate.imports.get(first)??first) &&
              scope.uses.some(u=>!u.glob&&!u.selfImport&&u.local===first&&u.path.length===2&&
                u.path[0]===first&&u.path[1]===first)))) current=undefined;
        const local = scope.localMacros.get(first);
        if (!current && local && !prefix) current = reference(local);
      }
      if (!current) {
        // A child or an absolute path can be queried before the root's
        // deferred macro invocations have populated the extern prelude.
        if (!isExtern && (scope.parent || absolute)) expandDeclarations(rootScope(scope.crate),seen);
        const declared = isExtern ? first : scope.crate.imports.get(first);
        const name = declared ?? first;
        const dir = scope.crate.dependencies.get(name);
        if (declared && !dir && scope.crate.conditional?.has(name) && !sysroot.has(name) && !externAvailable(scope.crate,name)) return;
        const shipped=declared && scope.crate.rustcPrivate ? privateDeps.get(name) : undefined;
        const dep = dir ? owners.get(dir) ?? extra.get(dir) : declared ? crates.get(name) ?? (shipped?.size===1 ? [...shipped][0] : undefined) :
          externAvailable(scope.crate,name) ? sysroot.get(name) : undefined;
        if (declared === "crate") current = moduleRef(rootScope(scope.crate));
        else if (dep && existsSync(dep.entry)) current = moduleRef(rootScope(dep));
        else if (declared || externAvailable(scope.crate,name)) {
          current = reference({name,kind:"external",owner:scope,vis:"pub",external:[name]});
        }
      }
    }
    for (let i=0;i<parts.length;i++) {
      if (!current) return;
      const name = parts[i];
      current = member(current,name,seen,asPrefix || i+1<parts.length,scope);
      if (current && !visible(current, scope)) throw new InvisiblePath("項目不可見 " + path.join("::"));
    }
    return current;
  }

  // Block imports are visible throughout their own block, including to
  // earlier use items. Explicit self:: still starts at the enclosing module.
  // A grouped self imports only the type namespace (rust-lang/rust#38293).
  // Unavailable external sources are reported separately by the audit.
  function hasTypeName(item:Resolved) {
    return !!(item.def.external || item.def.inferred || item.def.module ||
      ["type","struct","union","enum","trait"].includes(item.def.kind));
  }
  function blockBinding(scope:Scope,u:Use,frames:Use[][],cache:Map<Use,BlockSources>,prefix:boolean,limit=frames.length) {
    const first=u.path[0];
    if (u.extern || !first || ["self","super","crate"].includes(first)) return;
    // A single alias can denote both a function and a module. Break
    // recursive lookups separately for the leaf and the path prefix.
    function source(binding:Use,i:number) {
      const mode=prefix || binding.glob || binding.selfImport ? "prefix" : "direct";
      const sources=cache.get(binding) ?? {};
      if (mode in sources) return sources[mode];
      sources[mode]=undefined;
      cache.set(binding,sources);
      return sources[mode]=imported(scope,binding,frames.slice(i),cache,mode==="prefix");
    }
    for (let i=0;i<limit;i++) {
      const frame=frames[i];
      const localType=scope.localTypes.get(frame)?.get(first);
      if (localType) return reference(localType);
      const mod=scope.localModules.find(m=>m.frame===frame && m.name===first)?.scope;
      if (mod) return moduleRef(mod);
      const names:ImportNames={};
      for (const binding of frame) {
        if (binding.local!==first || first==="_" || binding===u || binding.glob) continue;
        const item=source(binding,i);
        if(prefix&&item?.def.external&&binding.path.length===2&&binding.path[0]===first&&binding.path[1]===first&&
           !binding.selfImport&&externalPrefix(scope,first))continue;
        if (item) bindName(names,first,binding.selfImport ? {...item,blockSelf:true} : item,binding.selfImport ? "self" : "named");
      }
      const explicit=prefix ? names.type : names.value ?? names.type ?? names.macro;
      // A value-only alias can shadow a value, but cannot replace the
      // module at the start of another path in the same use tree.
      if (explicit && (!prefix || hasTypeName(explicit))) return explicit;
      const globs:ImportNames={};
      for (const glob of frame) {
        if (!glob.glob || glob===u) continue;
        const base=source(glob,i);
        if (!base || base.def.external) continue;
        const item=member(base,first,new Set(),prefix,scope);
        if (!item || !visible(item,scope) || (prefix && !hasTypeName(item))) continue;
        bindName(globs,first,item,"glob");
      }
      const candidate=selectGlob(globs,first,prefix);
      if (candidate) return candidate;
    }
  }
  function imported(scope:Scope,u:Use,frames:Use[][]=[],cache=new Map<Use,BlockSources>(),asPrefix=false):Resolved|undefined {
    const prefix=asPrefix || u.glob || !!u.selfImport;
    let item=frames.length ? blockBinding(scope,u,frames,cache,prefix || u.path.length>1) : undefined;
    if (!item) item=follow(scope,frames.length ? u.path : importPath(scope,u),undefined,u.extern,prefix);
    else for (let i=1;i<u.path.length;i++) {
      item=member(item,u.path[i],new Set(),prefix || i+1<u.path.length,scope);
      if (!item) return;
      if (!visible(item,scope)) throw new SyntaxError("項目不可見 "+u.path.join("::"));
    }
    return item && u.selfImport && !hasTypeName(item) ? undefined : item;
  }

  function checkedImport(scope:Scope,u:Use,frames:Use[][]) {
    const item=imported(scope,u,frames);
    if (item && u.glob) checkGlob(item);
    // A public glob caps each member separately. A named reexport must
    // already have sufficient visibility even when nobody uses its alias.
    if (item && !item.def.external && !u.glob && u.vis) rebind(scope,u.local,u.vis,item);
    return item;
  }

  // A named import may also introduce a macro under the same alias.
  // Query the exporting module so a renamed or type-only reexport retains
  // its own visibility and cannot leak the defining module's macro.
  function companionImport(scope:Scope,u:Use,item:Resolved) {
    if (u.glob || u.selfImport || u.extern || item.variant || item.def.external ||
        item.def.kind==="macro" || item.name!==u.path.at(-1) ||
        item.def.module && !item.def.module.parent) return;
    const macro=lookup(item.via,item.name,new Set(),"macro");
    if (macro && visible(macro,scope)) return macro;
  }

  // A value-only declaration can share its import with a module or type.
  // Look up the exported spelling so each reexport controls visibility.
  function companionType(scope:Scope,u:Use,item:Resolved) {
    if (u.glob || u.selfImport || u.extern || item.variant || item.def.external ||
        !["fn","const","static"].includes(item.def.kind) || item.name!==u.path.at(-1)) return;
    try {
      const type=lookup(item.via,item.name,new Set(),true);
      if (type && type.def!==item.def && hasTypeName(type) && visible(type,scope)) return type;
    } catch (error) {
      // std::iter::once reexports a function through a module that
      // cannot itself be reached from the next reexporting scope.
      if (!(error instanceof InvisiblePath)) throw error;
    }
  }

  function checkGlob(item:Resolved) {
    if (item.variant || (!item.def.module && !item.def.variants && !item.def.external && !item.def.inferred))
      throw new SyntaxError("萬用匯入需要模組或列舉 "+item.name);
  }

  function globNames(item: Resolved, seen = new Set<Scope>()): Set<string> {
    const scope = item.def.module;
    if (!scope) {
      if (item.def.external) throw new SyntaxError("萬用匯入缺少外部來源 "+item.def.external.join("::"));
      checkGlob(item);
      if (!item.def.variants) throw new SyntaxError("萬用匯入缺少定義 "+item.name);
      return new Set(item.def.variants);
    }
    if (seen.has(scope)) return new Set();
    seen.add(scope);
    expandDeclarations(scope,new Set());
    const names = new Set([...scope.names.keys(), ...scope.modules.map(m => m.name)]);
    for (const u of scope.uses) {
      if (!u.glob) {
        if (u.local !== "_") names.add(u.local);
      } else {
        const nested = follow(scope, u.path, undefined, u.extern,true);
        if (nested) for (const n of globNames(nested, seen)) names.add(n);
      }
    }
    return names;
  }

  // Derive the Rust name from mod declarations. The disk path can be a
  // mod.rs, a #[path] override, or a file below an inline namespace.
  function rustPath(dep: Scope, item?: string): string {
    const segments = item ? [item] : [];
    for (let s=dep; s.parent; s=s.parent) segments.unshift(moduleRef(s).name);
    return [dep.crate.name,...segments].join("::");
  }

  function staticCow(scope:Scope,path:string[]) {
    const alias=follow(scope,path)?.def;
    if (!alias?.cowAlias) return false;
    const def=lookup(alias.owner,alias.cowAlias,new Set())?.def;
    const cow=def?.external?.join("::") ?? (def && sysroot.get(def.owner.crate.name)===def.owner.crate ? rustPath(def.owner,def.name) : undefined);
    return cow==="std::borrow::Cow" || cow==="alloc::borrow::Cow";
  }

  // Resolve public fields in the defining module, never against a consumer's
  // imports. A bare type parameter and Option<T> carry the same parameter.
  type FieldType={parameter:string;optional:boolean}|{definition:SymbolDef};
  const fieldCache=new Map<SymbolDef,Map<string,FieldType>>();
  function genericFields(def:SymbolDef) {
    const prior=fieldCache.get(def);
    if (prior) return prior;
    const fields=new Map<string,FieldType>(),owner=def.owner;
    for (const [field,{type,optional}] of def.genericFields ?? []) {
      if (def.parameters?.includes(type)) {
        if (optional && (owner.typePrelude===false || def.parameters.includes("Option") ||
            lookup(owner,"Option",new Set()))) continue;
        fields.set(field,{parameter:type,optional});
      } else if (!optional && owner.uses.some(u=>!u.glob && u.local===type)) {
        const item=lookup(owner,type,new Set()),dep=item?.def;
        if (item && !item.variant && dep?.kind==="struct" && dep.owner.crate.sourceRoot===root &&
            !dep.owner.inline.length && dep.vis==="pub" && !dep.lifetimes && dep.parameters?.length===0 &&
            visible(item,owner) && declaredTypes(dep.owner).has(dep.name)) fields.set(field,{definition:dep});
      }
    }
    fieldCache.set(def,fields);
    return fields;
  }
  const aliasMethods=new Map<SymbolDef,{methods:Set<string>;fields:Map<string,Set<string>>}>();
  function borrowedPredicates(def:SymbolDef) {
    const alias=def.regionAlias;
    if (!alias || def.owner.crate.sourceRoot!==root) return;
    if (aliasMethods.has(def)) return aliasMethods.get(def);
    function resolveType(scope:Scope,path:string[]) {
      const item=follow(scope,path);
      if (item && !item.variant && visible(item,scope) && item.def.owner.crate.sourceRoot===root &&
          !item.def.generated && !item.def.inferred && item.def.kind==="struct") return item.def;
    }
    const wrapper=resolveType(def.owner,alias.wrapper),arg=resolveType(def.owner,alias.argument);
    if (!wrapper || wrapper.lifetimes!==1 || wrapper.parameters?.length!==1 ||
        arg?.lifetimes!==1 || arg.parameters?.length!==0) return;
    const owner=wrapper.owner,target=owner.borrowedTargets?.get(wrapper.name);
    if (!target || target.args!==wrapper.genericHeader || owner.names.has("Deref") ||
        !owner.uses.some(u=>u.local==="Deref" && /^(std|core)::ops::Deref$/.test(u.path.join("::")))) return;
    const data=resolveType(owner,[target.target]);
    if (!data?.genericHeader || data.lifetimes || data.parameters?.length!==target.params.length ||
        data.owner.names.has("bool") || data.owner.uses.some(u=>u.local==="bool")) return;
    for (const id of target.params) {
      const param=follow(owner,[id]);
      if (!param || !visible(param,owner) || !["struct","type","enum"].includes(param.def.kind)) return;
    }
    const methods=new Set<string>();
    for (const impl of data.owner.inherentPredicates ?? []) {
      if (impl.name===data.name && impl.args===data.genericHeader)
        for (const id of impl.names) if (tsName(id)===id) methods.add(id);
    }
    // An inherent method on the wrapper wins before auto-dereferencing.
    for (const impl of owner.inherentPredicates ?? []) {
      if (impl.name===wrapper.name) for (const id of impl.methods) methods.delete(id);
    }
    // A field of the deref target is looked up in its defining module.
    // Preserve only public zero-argument predicates on concrete enums.
    const fields=new Map<string,Set<string>>();
    for (const [key,id] of data.directFields ?? []) {
      if (!id || wrapper.directFields?.has(key) || data.parameters.includes(id) || tsName(key)!==key) continue;
      const ref=follow(data.owner,[id]),type=ref?.def;
      if (!ref || ref.variant || !visible(ref,data.owner) || type?.kind!=="enum" ||
          type.vis!=="pub" || type.lifetimes || type.parameters?.length!==0 || type.generated || type.inferred ||
          type.owner.crate.sourceRoot!==root || type.owner.names.has("bool") || type.owner.uses.some(u=>u.local==="bool")) continue;
      const names=new Set<string>();
      for (const [member,result] of type.owner.enumAccessors ?? []) {
        const [owner,method]=member.split("::");
        if (owner===type.name && result==="bool" && tsName(method)===method) names.add(method);
      }
      if (names.size) fields.set(key,names);
    }
    const view={methods,fields};
    aliasMethods.set(def,view);
    return view;
  }

  function publicFields(def:SymbolDef) {
    const result=new Map<string,string>();
    if (def.genericFields) for (const [field,type] of genericFields(def)) {
      if ("parameter" in type) result.set(field,type.parameter+(type.optional ? " | null" : ""));
      else {
        const dep=type.definition;
        const path=modulePath(target(def.owner.file),target(dep.owner.file).replace(/\.ts$/,".types.ts"));
        result.set(field,(dep.owner===def.owner ? "" : "import("+JSON.stringify(path)+").")+dep.name);
      }
    }
    for (const [field,ty] of def.scalarFields ?? []) {
      if (!def.owner.names.has(ty) && !def.owner.uses.some(u=>u.glob || u.local===ty))
        result.set(field,ty==="bool" ? "boolean" : ty==="u128" ? "bigint" : "number");
    }
    for (const [field,{name,optional,slice}] of def.borrowedFields ?? []) {
      const sibling=def.owner.names.get(name);
      if (sibling?.lifetimes!==1 || sibling.parameters?.length!==0 || !declaredTypes(def.owner).has(name)) continue;
      if (optional && (def.owner.names.has("Option") || def.owner.uses.some(u=>u.glob || u.local==="Option"))) continue;
      result.set(field,(slice ? "readonly "+name+"[]" : name)+(optional ? " | null" : ""));
    }
    for (const [field,alias] of def.stringFields ?? []) {
      if (staticCow(def.owner,[alias])) result.set(field,"string");
    }
    return result;
  }

  function declaredTypes(owner:Scope,visibility:"pub"|"crate"="pub") {
    const types=new Map<string,string[]>();
    for (const def of owner.names.values()) {
      if (def.owner!==owner || def.vis!==visibility || def.inferred || def.generated || (def.foreign && !def.foreignType) || def.external ||
          !["struct","enum","type"].includes(def.kind) || !def.parameters) continue;
      if ([def.name,...def.parameters].some(name=>tsName(name)!==name ||
          ["any","unknown","string","number","boolean","bigint","symbol","never","object","undefined"].includes(name))) continue;
      types.set(def.name,def.parameters);
    }
    return types;
  }

  const flagsCache=new Map<SymbolDef,ReturnType<typeof flagInfo>>();
  const recordScopes=new Map<Scope,RecordScope>();
  const originals=new Map<RecordScope,Scope>();
  const recordImpls=new WeakMap<NonNullable<Crate["implIndex"]>,Map<SymbolDef,Set<RecordScope>>>();
  const nominalImpls=new WeakMap<NonNullable<Crate["implIndex"]>,Map<SymbolDef,Set<RecordScope>>>();
  // A macro may implement methods on a receiver originally defined in
  // another module. Inspect the expansion in the defining crate, retaining
  // the invocation scope for resolving its argument and return types.
  const generatedMethods=new WeakMap<SymbolDef,Map<string,ReturnType<RecordScope["generatedMethod"]>>>();
  function generatedMethod(owner:Scope,receiver:string,name:string){
    const symbol=owner.names.get(receiver);
    if(!symbol||symbol.owner!==owner||owner.crate.sourceRoot!==root)return;
    let cache=generatedMethods.get(symbol);
    if(!cache)generatedMethods.set(symbol,cache=new Map());
    if(cache.has(name))return cache.get(name);
    const results:NonNullable<ReturnType<RecordScope["generatedMethod"]>>[]=[],seen=new Set<string[]>();
    visitTarget(owner.crate,candidate=>{
      if(candidate.inline.length)return;
      if(candidate.calls.some(call=>call.args.includes(name)))expandDeclarations(candidate,new Set());
      for(const def of candidate.names.values()){
        const tokens=def.expansion?.tokens;
        if(!tokens||seen.has(tokens))continue;
        seen.add(tokens);
        if(!tokens.includes(name)||!tokens.includes(receiver))continue;
        const method=inherentMethod(tokens,receiver,name);
        if(!method)continue;
        const local=receiverType(candidate,[receiver]);
        if(local?.def===symbol&&!local.variant&&visible(local,candidate)){
          results.push({scope:recordScope(candidate),signature:method.signature.split(" "),
            implementation:()=>declaration(tokens.slice(method.start,method.end))});
        }
      }
    });
    if(results.length>1)throw SyntaxError("ambiguous generated method "+name);
    cache.set(name,results[0]);
    return results[0];
  }
  function recordImplScopes(owner:Scope,name:string,includeSpecializedIn?:Scope){
    const symbol=owner.names.get(name);
    if(!symbol||owner.crate.sourceRoot!==root)return [];
    const crate=includeSpecializedIn?.crate??owner.crate;
    const index=implIndex(crate),cache=includeSpecializedIn?nominalImpls:recordImpls;
    let byType=cache.get(index);
    if(!byType){
      byType=new Map();
      // Several methods share one receiver path. Resolve it once, in
      // the impl's scope, comparing nominal types rather than spelling.
      const scopes=new Set<Scope>();
      if(includeSpecializedIn)visitTarget(crate,candidate=>{if(candidate.implReceivers)scopes.add(candidate);});
      else for(const list of index.methods.values())for(const s of list)scopes.add(s);
      for(const candidate of scopes){
        if(candidate.inline.length)continue;
        const paths=includeSpecializedIn?candidate.implReceivers!:new Set<string>();
        if(!includeSpecializedIn)
          for(const entries of candidate.inherentFunctions?.values()??[])for(const entry of entries)
            if(!entry.pattern)paths.add(entry.path.join("::"));
        for(const path of paths){
          let receiver;
          try{receiver=receiverType(candidate,path.split("::"));}
          catch(e){if(e instanceof SyntaxError)continue;throw e;}
          if(!receiver||receiver.variant||!includeSpecializedIn&&receiver.def.owner.crate!==crate||!visible(receiver,candidate))continue;
          let set=byType.get(receiver.def);
          if(!set)byType.set(receiver.def,set=new Set());
          set.add(recordScope(candidate));
        }
      }
      cache.set(index,byType);
    }
    return byType.get(symbol)??[];
  }
  // Inherit the chain captured at the child's mod statement. Reading the
  // parent's final scope here would see later definitions and shadowing.
  function inheritedMacro(scope:Scope,name:string){
    const inherited=scope.parent?.moduleMacros?.get(moduleRef(scope).name);
    for(let binding=inherited;binding;binding=binding.previous)
      if(binding.name===name&&binding.def)return binding.def;
  }
  // A glob does not mask the entire prelude. An unresolved glob, on the
  // other hand, is not evidence of absence. Inspect visible reexports too,
  // and break cycles such as a parent exporting a child that imports it.
  function knownPreludeGlobs(from:Scope,scope:Scope,id:string,seen:Set<Scope>):boolean{
    if(seen.has(scope))return true;
    seen.add(scope);
    for(const u of scope.uses){
      if(scope!==from&&!visible({via:scope,vis:u.vis},from))continue;
      if(!u.glob){
        if(u.local===id)return false;
        continue;
      }
      const source=follow(scope,u.path,new Set(),u.extern,true);
      // With no sysroot, the stable std::io::prelude still has a closed
      // surface. It reexports only the four I/O traits.
      if(source?.def.external?.join("::")==="std::io::prelude"&&visible(source,scope)&&
        !["BufRead","Read","Seek","Write"].includes(id))continue;
      if(!source||source.def.external||source.variant||!visible(source,scope))return false;
      const target=source.def.module;
      if(target){
        if(!knownPreludeGlobs(from,target,id,seen))return false;
      }else if(!source.def.variants)return false;
    }
    return true;
  }
  // #![no_std] replaces std::prelude with core::prelude. Resolve a
  // checked name through the edition's actual reexports, independently
  // of aliases such as "extern crate std" in the consumer. In particular
  // the core prelude never supplies Vec, Box, String or their macros.
  const coreNames=new Map<string,string>();
  for(const [mod,items] of Object.entries({
    marker:"Copy Send Sized Sync Unpin",ops:"Drop Fn FnMut FnOnce AsyncFn AsyncFnMut AsyncFnOnce",
    mem:"drop align_of align_of_val size_of size_of_val",clone:"Clone",cmp:"Eq Ord PartialEq PartialOrd",
    convert:"AsMut AsRef From Into TryFrom TryInto",default:"Default",
    iter:"DoubleEndedIterator ExactSizeIterator Extend IntoIterator Iterator FromIterator",
    future:"Future IntoFuture",option:"Option",result:"Result","option::Option":"Some None","result::Result":"Ok Err",
  }))for(const key of items.split(" "))coreNames.set(key,mod);
  function corePrelude(scope:Scope,id:string){
    const mod=coreNames.get(id);
    if(!mod)return false;
    if(!sysroot.has("core")){
      if(["FromIterator","TryFrom","TryInto"].includes(id))return Number(scope.crate.edition)>=2021;
      if(["Future","IntoFuture"].includes(id))return Number(scope.crate.edition)>=2024;
      return true;
    }
    const item=preludeItem(scope,id);
    if(!item)return false;
    const origin=follow(scope,["","core",...mod.split("::"),id]);
    return !!origin&&origin.vis==="pub"&&item.def===origin.def&&item.variant===origin.variant;
  }
  const aliasExpansions=new WeakMap<string[],string[]>();
  function recordScope(scope:Scope):RecordScope{
    const cached=recordScopes.get(scope);
    if(cached)return cached;
    let source:ReturnType<typeof recordDeclarations>|undefined;
    let aliases:ReturnType<typeof recordDeclarations>|undefined;
    const configuredExpansions=new WeakMap<string[],string[]>();
    function definition(path:string[]){
      // The local macro translator handles position-dependent definitions
      // in this file. Qualified invocations only use the path namespace.
      if(path.length===1&&!scope.localMacros.has(path[0])){
        const inherited=inheritedMacro(scope,path[0]);
        if(inherited)return inherited;
      }
      return macroPath(scope,path,new Set())?.def;
    }
    const methodTraits=new Map<string,RecordBinding[]>();
    const view:RecordScope={
      id:rustPath(scope),file:scope.file,registry:packageRoots.get(scope.crate.sourceRoot),
      // Build dependencies have their own extern prelude, independent of
      // normal source imports. Keep the selected Cargo.lock workspace.
      buildInput(dependency){
        if(outDirs.has(packageRoots.get(scope.crate.sourceRoot)??scope.crate.name))return;
        const build=generators.get(scope.crate),path=build?.deps.get(dependency);
        const provider=path&&owners.get(path);
        if(!build||!provider||!packageRoots.has(provider.sourceRoot))return;
        return {script:configure(rustTokens(readFileSync(build.file,"utf8")),scope.crate.cfg,true),
          provider:recordScope(rootScope(provider))};
      },
      packageTokens:packageRoots.has(scope.crate.sourceRoot)&&!scope.inline.length&&!scope.crate.fragments
        ?()=>configure(rustTokens(readFileSync(scope.file,"utf8")),scope.crate.cfg):undefined,
      libraryTokens:libraryRoot&&scope.crate.sourceRoot===libraryRoot&&!scope.inline.length&&!scope.crate.fragments
        ?()=>configure(rustTokens(readFileSync(scope.file,"utf8")),scope.crate.cfg):undefined,
      local:scope.crate.sourceRoot===root&&!scope.inline.length&&!scope.crate.fragments,
      directory:()=>view.local&&basename(scope.file)==="mod.rs"&&
        !existsSync(join(dirname(scope.file),"index.rs"))&&!existsSync(dirname(scope.file)+".rs"),
      parent:()=>scope.parent&&!scope.parent.inline.length?recordScope(scope.parent):undefined,
      child(name){
        const next=child(scope,name);
        if(next&&next.parent===scope&&!next.inline.length)return recordScope(next);
      },
      *children(){
        expandDeclarations(scope,new Set());
        for(const mod of scope.modules){
          if(mod.body)continue;
          const item=view.child(mod.name);
          if(item?.local)yield item;
        }
      },
      inlineParent(){
        const group=scope.parent,owner=group?.parent;
        if(!view.local||!group||!owner||group.inline.length!==1||owner.inline.length||
            group.dir!==dirname(scope.file)||existsSync(join(group.dir,"index.rs"))||
            existsSync(group.dir+".rs"))return;
        return {owner:recordScope(owner),group:recordScope(group),name:group.inline[0]};
      },
      // A generated module's public type alias may appear in the signature
      // of its parent. Only the configured body that created this exact
      // child and binding supplies the target. No child is a separate file.
      inlineAlias(name){
        const owner=scope.parent,def=scope.names.get(name);
        if(!owner||!recordScope(owner).local||scope.inline.length!==1||scope.file!==owner.file||
          def?.kind!=="type"||def.owner!==scope||def.vis!=="pub"||
          def.expansion!==expandedModules.get(scope))return;
        const group=scope.inline[0],decl=owner.modules.find(m=>m.name===group);
        if(!decl?.body||owner.children.get(group)!==scope)return;
        if(!aliases){
          const expanded=def.expansion?.tokens??inlineOrigins.get(decl.body);
          let tokens=expanded?aliasExpansions.get(expanded):recordScope(owner).source().tokens;
          if(expanded&&!tokens){
            tokens=configure(expanded,scope.crate.cfg);
            aliasExpansions.set(expanded,tokens);
          }
          const body=tokens&&inlineBody(tokens,group);
          if(!body)return;
          aliases=recordDeclarations(body);
        }
        const d=aliases.items.get(name);
        if(d?.vis==="pub"&&d.row[d.start]==="type")return d;
      },
      // Resolve inline declarations only through a verified direct owner.
      // The enclosing source is still the only file eligible for emission.
      inlineSource(parent){
        const owner=scope.parent;
        if(!owner||!parent.local||recordScope(owner)!==parent||scope.file!==owner.file||scope.inline.length!==1)return;
        const name=scope.inline[0],decl=owner.modules.find(m=>m.name===name);
        if(!decl?.body||owner.children.get(name)!==scope||expandedModules.has(scope))return;
        return source??=recordDeclarations(decl.body);
      },
      source(){
        if(!view.local)throw SyntaxError("無法投影外部或行內模組 "+view.id);
        if(!source){
          const tokens=configure(rustTokens(readFileSync(scope.file,"utf8")),scope.crate.cfg);
          source=recordDeclarations(includes(scope.file,tokens,scope.crate.cfg,true,root));
        }
        return source;
      },
      // A registry input may expose methods on an instance supplied by
      // the caller. Keep it separate from local, executable providers.
      registryStruct(name){
        const def=scope.names.get(name),dir=scope.crate.sourceRoot;
        if(!packageRoots.has(dir)||scope.inline.length||scope.crate.fragments||
           !def||def.owner!==scope||def.kind!=="struct"||def.vis!=="pub"||
           def.generated||def.inferred||def.expansion||def.sharedName||def.foreignItem)return;
        if(!source){
          if(!within(dir,scope.file))return;
          source=recordDeclarations(configure(rustTokens(readFileSync(scope.file,"utf8")),scope.crate.cfg));
        }
        const item=source.items.get(name);
        if(item?.vis==="pub"&&item.row[item.start]==="struct"&&identifierName(item.row[item.start+1])===name)
          return source;
      },
      implementations(name){return recordImplScopes(scope,name);},
      expansion(name){
        const def=scope.names.get(name),tokens=def?.expansion?.tokens;
        if(!view.local||def?.owner!==scope)return;
        if(def.configuredExpansion)return def.configuredExpansion;
        if(!tokens)return;
        let configured=configuredExpansions.get(tokens);
        if(!configured){
          configured=configure(tokens,scope.crate.cfg,true);
          configuredExpansions.set(tokens,configured);
        }
        return configured;
      },
      // These scopes are only candidates. A signature consumer must still
      // resolve the complete receiver and trait in each declaring scope.
      implScopes(receiver){
        const owner=originals.get(receiver.owner);
        return owner&&view.local?recordImplScopes(owner,receiver.name,scope):[];
      },
      methodTraits(name){
        const prior=methodTraits.get(name);
        if(prior)return prior;
        const bindings:RecordBinding[]=[];
        for(const def of valueTraits(scope,name,[]).traits){
          if(def.kind!=="trait"||def.traitValues?.get(name)!=="fn")continue;
          const owner=recordScope(def.owner);
          bindings.push({kind:def.kind,name:def.name,owner,via:owner});
        }
        methodTraits.set(name,bindings);
        return bindings;
      },
      generatedMethod:(receiver,name)=>generatedMethod(scope,receiver,name),
      derivedBounds(name){
        const bounds:string[][]=[];
        const def=scope.names.get(name);
        for(const path of def?.deriveInput?.paths??[]){
          if(path.length===1&&scope.localMacros.has(path[0]))continue;
          const macro=macroPath(scope,path,new Set())?.def;
          if(!macro?.deriveHandler)continue;
          const handler=follow(macro.owner,macro.deriveHandler,new Set())?.def;
          if(handler?.kind!=="fn"||handler.owner.crate.sourceRoot!==root)continue;
          const source=recordScope(handler.owner);
          const row=source.local&&source.source().items.get(handler.name)?.row;
          if(!row)continue;
          for(let i=0;i<row.length;i++){
            if(row[i]!=="bound_impl"||row[i+1]!=="("||row[i+2]!=="quote"||row[i+3]!=="!"||
               !["(","[","{"].includes(row[i+4])||row[i+5]!=="::"||
               deriveImplQuote(row,i+6)!==handler.name)continue;
            const quoted=row.slice(i+5,groupEnd(row,i+4)-1);
            if(!quoted.includes("#"))bounds.push(quoted);
          }
        }
        return bounds;
      },
      expandedImpls(){
        expandDeclarations(scope,new Set());
        return scope.expandedImpls??[];
      },
      variant(path){
        const found=receiverType(scope,path.map(identifierName));
        if(!found?.variant||found.def.kind!=="enum"||!visible(found,scope))return;
        return {owner:recordScope(found.def.owner),name:found.def.name,variant:found.variant};
      },
      globs:()=>scope.uses.filter(u=>u.glob).map(u=>u.path),
      find(path,asPrefix){
        const found=receiverType(scope,path.map(identifierName),asPrefix);
        if(!found||found.variant||!visible(found,scope))return;
        const def=found.def;
        const flags=def.flags&&verifiedFlags(def,true);
        const index=def.kind==="struct"&&def.expansion?indexType(def.name,def.expansion):undefined;
        const external=def.external?.join("::") ??
          (sysroot.get(def.owner.crate.name)===def.owner.crate?rustPath(def.owner,def.name):undefined);
        return {name:def.name,owner:recordScope(def.owner),via:recordScope(found.via),kind:def.kind,external,
          fixedAlias:def.fixedAlias,foreignItem:def.foreignItem,intrinsic:def.intrinsic,symbolType:spanSymbol(def),
          symbolValue:spanConstant(def),symbolCharacter:spanCharacter(def),
          hashMap:def.kind==="type"&&def.name==="FxHashMap"&&
            rustPath(def.owner)==="rustc_hash"&&packageRoots.has(def.owner.crate.sourceRoot),
          hashSet:def.kind==="type"&&def.name==="FxHashSet"&&
            rustPath(def.owner)==="rustc_hash"&&packageRoots.has(def.owner.crate.sourceRoot),
          indexType:!!index,indexMax:index?.max,indexConstantType:def.kind==="const"?indexConstantType(def):undefined,
          expandedDeclaration:def.expandedDeclaration,expandedRecord:def.expandedRecord,expanded:def.expandedEnum,partialEq:def.expandedPartialEq,flags:flags&&{...flags,source:def.flags!.source}};
      },
      libraryItem(id){
        const item=lookup(scope,id,new Set())??preludeItem(scope,id);
        if(item?.def.kind==="trait"&&!item.variant&&visible(item,scope)&&standardCrate(item.def.owner.crate))
          return rustPath(item.def.owner,item.def.name);
      },
      prelude(id){
        if(scope.typePrelude===false||scope.noImplicitPrelude||scope.crate.explicitPrelude||
           scope.names.has(id)||scope.localMacros.has(id)||scope.uses.some(u=>!u.glob&&u.local===id))return false;
        if(scope.noPrelude&&(scope.typePrelude!=="core"||!corePrelude(scope,id)))return false;
        if(!scope.uses.some(u=>u.glob))return true;
        return !lookup(scope,id,new Set())&&knownPreludeGlobs(scope,scope,id,new Set());
      },
      primitive(id){
        const item=lookup(scope,id,new Set());
        // An import of the standard str module still leaves the primitive
        // available in type position when indexing without library sources.
        if(id==="str"&&item?.def.external&&["std::str","core::str"].includes(item.def.external.join("::")))
          return true;
        return item?!!item.def.module:!scope.uses.some(u=>!u.glob&&u.local===id);
      },
      accessible(owner,vis){return visible({via:originals.get(owner)!,vis},scope);},
      orderedIndex(path){
        const item=follow(scope,path);
        if(!item||item.variant||!visible(item,scope))return;
        const def=item.def;
        if(def.kind!=="struct"||!def.expansion||def.owner.crate.sourceRoot!==root||def.vis!=="pub")return;
        return orderableIndex(def.name,def.expansion,false);
      },
      privateIndex(path,args){
        const input=procInput(path,false,args);
        if(!view.local||input?.kind!=="struct"||input.vis||input.constants.length)return;
        expandDeclarations(scope,new Set());
        const record=scope.names.get(input.name);
        if(!record?.expansion||record.owner!==scope||record.kind!=="struct"||record.vis||
           indexInputs.get(record.expansion)!==JSON.stringify([path,args]))return;
        return orderableIndex(input.name,record.expansion);
      },
      quoted(path,input){
        const def=definition(path);
        if(!def?.proc?.delegate||def.proc.attribute)return;
        expandDeclarations(scope,new Set());
        return quoteCalls.get(scope)?.find(c=>c.macro===def&&!c.frames&&
          c.args.length===input.length&&c.args.every((t,i)=>t===input[i]))?.tokens.slice();
      },
      expand(path,input){
        const def=definition(path);
        const rules=def&&invocationRules(def);
        if(def&&rules)return expandImports(rules,input,macroOrigin(def.owner.crate,scope.crate));
      },
      derive(name,helper){
        const accepts=(def?:SymbolDef)=>def?.derive===true&&def.deriveHelpers?.includes(helper);
        for(const u of scope.uses){
          if(!u.glob&&u.local===name){
            const def=imported(scope,u)?.def;
            if(def&&accepts(def))return recordScope(def.owner);
          }
        }
        const def=lookup(scope,name,new Set())?.def;
        if(def&&accepts(def))return recordScope(def.owner);
      },
      wideFlags(path,args){
        const def=definition(path),pkg=def?.owner.crate;
        if(!def||def.kind!=="macro"||!pkg||pkg.name!=="bitflags"||def!==pkg.macros.get("bitflags")||
            !packageRoots.has(pkg.sourceRoot))return;
        const bits=lookup(rootScope(pkg),"Bits",new Set())?.def.owner.emptyBits;
        const wide=bits&&flagInfo({path,args,source:args.join(" ")},
          id=>exportedRules(pkg,[id],false,scope.crate.edition),bits,undefined,true);
        if(wide?.bitOr)return wide.values;
      },
      macro(path){
        const def=definition(path);
        if(def?.kind==="macro")return {name:def.name,owner:recordScope(def.owner),rules:invocationRules(def),
          ...def.owner.crate.procMacro&&def.proc?.attribute?{attribute:true}:{}};
      },
    };
    recordScopes.set(scope,view);
    originals.set(view,scope);
    return view;
  }
  function verifiedFlags(def:SymbolDef,inline=false) {
    const input=def.flags;
    if (!input || input.path.length!==2 || def.owner.crate.sourceRoot!==root ||
        !inline&&def.owner.inline.length || def.owner.crate.macroSources.has(input.path[0])) return;
    if (flagsCache.has(def)) return flagsCache.get(def);
    const dir=def.owner.crate.dependencies.get(input.path[0]);
    const pkg=dir && owners.get(dir);
    if (!pkg || pkg.name!=="bitflags" || !packageRoots.has(pkg.sourceRoot)) return;
    if (def.owner.inline.length) {
      // A local name in this inline module may shadow the extern crate.
      // Resolve the macro again at this exact site before exposing flags.
      const macro=macroPath(def.owner,input.path,new Set())?.def;
      if (!macro || macro!==pkg.macros.get("bitflags") || input.args[0]!=="impl" || !def.flagStorage) return;
    }
    const bits=lookup(rootScope(pkg),"Bits",new Set())?.def.owner.emptyBits;
    const info=bits && flagInfo(input,id=>exportedRules(pkg,[id],false,def.owner.crate.edition),bits,
      def.flagStorage??def.tupleScalar);
    flagsCache.set(def,info);
    return info;
  }

  // Type-only consumers and modules using sym/kw constants must agree
  // on the representation, including through aliases and re-exports.
  function spanSymbol(def:SymbolDef) {
    return def.kind==="struct" && def.owner.crate.sourceRoot===root &&
      def.parameters?.length===0 && !def.lifetimes && !def.generated && !def.inferred &&
      rustPath(def.owner,def.name)==="rustc_span::symbol::Symbol";
  }

  function spanConstant(def:SymbolDef){
    if(def.kind!=="const"||!def.owner.parent||def.owner.crate.sourceRoot!==root||
       rustPath(def.owner.parent)!=="rustc_span::symbol")return;
    return def.owner.symbolValues?.get(def.name)??(def.charSymbol&&characterValue(def.owner,def.charSymbol));
  }
  function spanCharacter(def:SymbolDef){
    const fn=def.charConstructor,owner=def.owner;
    if(!fn||!owner.parent||owner.crate.sourceRoot!==root||rustPath(owner.parent)!=="rustc_span::symbol")return;
    return (char:string)=>Array.from(char).length===1&&char.isWellFormed()?
      characterValue(owner,{fn,char},true):undefined;
  }
  function characterValue(owner:Scope,charSymbol:{fn:string;char:string},intern=false) {
    if (!owner.parent || owner.typePrelude===false) return;
    expandDeclarations(owner.parent,new Set());
    const bases=owner.parent.symbolBases;
    if (!bases) return;
    // sym_generated::* also exports constants named Option, char and u32.
    // Value bindings do not shadow the types used in the const function.
    for (const id of intern?["Option","char","u32","Default","u8"]:["Option","char","u32"]) {
      const binding=lookup(owner,id,new Set());
      if (binding && !["const","static","fn","macro"].includes(binding.def.kind)) return;
    }
    const ranges=owner.names.get(charSymbol.fn)?.symbolRanges;
    const symbol=lookup(owner,"Symbol",new Set());
    if (!ranges || !symbol || !spanSymbol(symbol.def) || !visible(symbol,owner)) return;
    const n=charSymbol.char.charCodeAt(0);
    const range=ranges.find(r=>r.first<=n && n<=r.last);
    if (!range) return intern?charSymbol.char:undefined;
    const table=bases.get(range.base);
    if (table && table.charCodeAt(0)===range.first && table.length>range.last-range.first)
      return table[n-range.first];
  }

  function compilerTypes(owner:Scope,types:Map<string,string[]>) {
    return opaqueDeclarations(rustPath(owner),types,id=>{
      const def=owner.names.get(id)!,fields=publicFields(def);
      const view=borrowedPredicates(def);
      for (const method of view?.methods ?? []) fields.set(method,"() => boolean");
      for (const [field,names] of view?.fields ?? [])
        fields.set(field,"{ "+[...names].map(name=>name+"(): boolean;").join(" ")+" }");
      return fields;
    },undefined,
      id=>owner.names.get(id)?.lifetimes ?? 0,
      id=>{
        const def=owner.names.get(id)!;
        if (spanSymbol(def)) return "string";
        if (verifiedFlags(def)) return "number";
        if (indexType(id,def.expansion)) return "number & "+indexBrand(rustPath(owner,id));
      });
  }

  // A standalone identifier and a qualified index method must refer to
  // exactly the same expansion, including the macro's free constants.
  function indexSource(def:SymbolDef):VerifiedIndex|undefined {
    if (!def.indexConstant && def.expansion?.origin!=="rustc_index_macros::newtype_index") return;
    const owner=def.owner;
    if (owner.inline.length || owner.crate.sourceRoot!==root) return;
    const type=def.indexConstant?.type ?? (def.kind==="struct" ? def.name :
      def.expansion?.tokens[def.expansion.tokens.indexOf("struct")+1]);
    const record=type && owner.names.get(type);
    if (!record || record.vis!=="pub" || record.kind!=="struct" || record.owner!==owner) return;
    const index=indexType(record.name,record.expansion);
    if (!index || [...index.constants.keys()].some(id=>owner.names.get(id)?.expansion!==record.expansion)) return;
    return {record,index};
  }
  function indexConstantType(def:SymbolDef) {
    if (def.vis!=="pub" || def.owner.names.get(def.name)!==def) return;
    const key=indexSource(def);
    if (!key) return;
    const {record,index}=key;
    if (def.expansion) return def.expansion===record.expansion && index.constants.has(def.name) ? record.name : undefined;
    if (def.indexConstant?.type===record.name && tsName(def.name)===def.name) return record.name;
  }

  // Local declarations and remote imports must generate identical providers,
  // including constants defined outside the macro itself.
  function indexProvider(file:string,record:SymbolDef,index:NonNullable<ReturnType<typeof indexType>>,
                         mode:string[]|"group"|"named",publicPath?:string) {
    const owner=record.owner;
    const constants=new Map<string,string>();
    for (const entry of owner.names.values()) if (entry.indexConstant?.type===record.name &&
        entry.owner===owner && !entry.expansion && tsName(entry.name)===entry.name)
      constants.set(entry.name,entry.indexConstant.member);
    const members=new Set([...index.constants.keys(),...constants.keys(),record.name]);
    const identity=rustPath(owner,record.name);
    const key=mode==="group" ? rustPath(owner)+"::{"+[...members].join(", ")+"}" : identity.replaceAll("::","/");
    const path=target(owner.file).replace(/\.ts$/,"."+record.name+".index.ts");
    let alias=publicPath;
    if (Array.isArray(mode)) {
      const base=mode.join("::")+"::"+record.name;
      const previous=indexAliases.get(base) ?? priorPaths?.[base]?.[0];
      alias=previous && resolve(out,previous)!==path ? base+"::"+rustPath(owner) : base;
      indexAliases.set(alias,path);
    }
    const spec=dependencyPaths.request(resolve(file),key,path,()=>
      indexModule(index,identity,constants,owner.indexMembers?.get(record.name)).ts,alias);
    runtimeCompatUsers.add(resolve(file));
    return {spec,members};
  }

  function publicScope(scope: Scope) {
    for (let current=scope; current.parent; current=current.parent) {
      if (moduleRef(current).vis!=="pub") return false;
    }
    return true;
  }

  // A facade may still depend on untranslated modules. Its exact public
  // Rust name can point at a completed definition with the same TS export.
  // Never substitute a whole namespace, a renamed item or an inferred name.
  const forwardedBy=new Map<string,string>();
  function directProvider(item:Resolved) {
    const {def,via,name}=item;
    return via!==def.owner && via.file!==def.owner.file && !via.inline.length && !def.owner.inline.length &&
      via.crate.sourceRoot===root && def.owner.crate.sourceRoot===root &&
      item.vis==="pub" && def.vis==="pub" && publicScope(via) && name===def.name &&
      !def.module && !item.variant && !def.generated && !def.inferred && !def.expansion && !def.foreign &&
      ["enum","struct","fn","const","type","trait"].includes(def.kind);
  }
  // Only a direct child gets a grouped route. The @ segment cannot be
  // mistaken for a Rust module name or used to resolve private items.
  function childGroup(parent:Scope,child:Scope) {
    if (child.parent!==parent || child.inline.length || parent.inline.length) return;
    return rustPath(parent).replaceAll("::","/")+"/@"+moduleRef(child).name;
  }
  const runtimeExports=new Map<string,Set<string>>();
  function mappedModule(via:Scope,next:Scope,spec:string) {
    const current=requested.get(via.file)?.get(spec);
    if (current!==undefined) return current===next.file;
    const previous=priorPaths?.[spec];
    return Array.isArray(previous) && previous.length===1 && typeof previous[0]==="string" &&
      resolve(out,previous[0])===target(next.file);
  }
  function forwardingLink(via:Scope,name:string,def:SymbolDef,ts:string,aliases:boolean,
                     load:(file:string)=>string|undefined,runtime:boolean) {
    // Different glob paths may carry the same Rust definition. Follow only
    // the binding the TS module actually emitted, after checking Rust priority.
    const route=forwardedBinding(ts,name,!runtime && (def.kind==="trait" || def.kind==="struct"));
    if (!route && !starExport(via,ts,def,load)) return;
    for (const glob of [false,true]) {
      let selected:Resolved|undefined;
      let found=false;
      for (const u of via.uses) {
        if (u.vis!=="pub" || u.extern || u.glob!==glob || (!glob && u.local!==name)) continue;
        const source=imported(via,u);
        const link=glob && source ? member(source,name,new Set()) : source;
        if (!link || link.def!==def || link.vis!=="pub" || link.variant) continue;
        found=true;
        if (route && (link.name!==route.original ||
            !forwardingSources(via,link,aliases).some(path=>JSON.stringify(path)===route.source))) continue;
        if (selected && (link.via!==selected.via || link.name!==selected.name)) return;
        selected=link;
      }
      if (found) return selected;
    }
  }
  function starMember(scope:Scope,item:Resolved) {
    const {def}=item;
    return item.vis==="pub" && item.via===scope && !def.module && !def.foreign &&
      !def.generated && !def.inferred && !def.expansion && !def.external && def.kind!=="macro";
  }
  // Pure crate facades may emit a single export-star. Recheck the
  // complete upstream export set, including type-only names erased by Bun.
  function starExport(via:Scope,ts:string,def:SymbolDef,load:(file:string)=>string|undefined) {
    if (via.parent || via.uses.length!==1 || via.names.size || via.modules.length ||
        def.owner.parent || via.crate===def.owner.crate || def.owner.crate.sourceRoot!==root ||
        def.vis!=="pub" || !ts.includes("export *")) return false;
    const u=via.uses[0],spec=rustPath(def.owner)+"::";
    if (!u.glob || u.vis!=="pub" || !mappedModule(via,def.owner,spec)) return false;
    const source=imported(via,u);
    if (source?.def.module!==def.owner || rustTokens(ts).join(" ")!=='export * from '+JSON.stringify(spec)+' ;') return false;
    const body=load(def.owner.file);
    if (!body || !/^\w+$/.test(def.name)) return false;
    if (def.kind==="fn") {
      if (!hasExport(body,def,load)) return false;
    } else if (def.kind!=="trait" || !new RegExp("^export interface "+def.name+"\\b","m").test(body)) return false;
    const bindings=new Map<string,{item:Resolved}>();
    for (const name of globNames(source)) {
      const item=member(source,name,new Set());
      if (item?.vis!=="pub") continue;
      if (!starMember(def.owner,item)) return false;
      bindings.set(name,{item});
    }
    return bindings.get(def.name)?.item.def===def && completeExports(body,bindings);
  }
  function forwardingSources(via:Scope,link:Resolved,aliases:boolean) {
    const next=link.via;
    if (next.crate.sourceRoot!==root) return [];
    if (via.crate===next.crate || !managed || !aliases)
      return [modulePath(target(via.file),target(next.file))];
    // A dependency alias is local to Cargo.toml. The emitted module key
    // uses the public Rust route, shared by siblings or scoped to one item.
    if (!publicScope(next)) return [];
    return [rustPath(next,link.name),rustPath(next)].filter(spec=>mappedModule(via,next,spec));
  }
  // The emitter uses either a direct reexport or a separate import
  // and export when another item also needs the local binding.
  function forwardedBinding(ts:string,local:string,typeOnly:boolean) {
    // Generated imports use double-quoted paths. Only consider
    // top-level statements, outside comments and quoted examples.
    const offsets:number[]=[];
    const tokens=rustTokens(ts,false,offsets);
    if (tokens.includes("`")) return;
    let route:{original:string;source:string}|undefined;
    let exported=false;
    for (let i=0;i<tokens.length;i++) {
      if (["{","(","["].includes(tokens[i])) { i=groupEnd(tokens,i)-1; continue; }
      if (tokens[i]!=="import" && tokens[i]!=="export") continue;
      const end=ts.indexOf("\n",offsets[i]);
      const line=ts.slice(offsets[i],end<0 ? undefined : end);
      const match=/^(export|import) (type )?\{ (.+) \}(?: from ("[^"]+"))?;$/.exec(line);
      if (!match) continue;
      for (const entry of match[3].split(", ")) {
        if (typeOnly!==(!!match[2] || entry.startsWith("type "))) continue;
        const [original,alias=original]=entry.replace(/^type /,"").split(" as ");
        if (alias!==local) continue;
        if (match[4]) {
          if (route) return;
          route={original,source:match[4]};
        } else if (original!==local) return;
        if (match[1]==="export") {
          if (exported) return;
          exported=true;
        }
      }
    }
    if (exported) return route;
  }
  // Bun sees every binding in a multi-declarator const, but ignores type
  // aliases and ambient declarations that disappear during TS erasure.
  function hasRuntimeExport(ts:string,name:string) {
    let values=runtimeExports.get(ts);
    if (!values) {
      try { values=new Set(new Bun.Transpiler({loader:"ts"}).scan(ts).exports); }
      catch { return false; }
      runtimeExports.set(ts,values);
    }
    return values.has(name);
  }
  function recordHeader(provider:string,header:string,testClass=false) {
    const offsets:number[]=[];
    const tokens=rustTokens(provider,false,offsets);
    // Restrict templates in a numeric test provider to ordinary text and
    // identifier interpolation. No nested code can masquerade as a class.
    for(let i=0;i<tokens.length;i++)if(tokens[i]==="`"){
      const end=tokens.indexOf("`",i+1);
      if(!testClass||end<0||tokens[i-1]!=="return"||tokens[end+1]!==";"||
         !/^`(?:[\w .:/-]|\$\{[$A-Za-z_][$\w]*\})*`$/.test(provider.slice(offsets[i],offsets[end]+1)))return false;
      i=end;
    }
    for (let i=0;i<tokens.length;i++) {
      if (["{","(","["].includes(tokens[i])) i=groupEnd(tokens,i)-1;
      else if (tokens[i]==="export" && provider.startsWith(header,offsets[i])) return true;
    }
    return false;
  }
  // This proves the parameter list for type use only. A constructor,
  // field read or runtime reexport still needs its own provider checks.
  // A class can use Rust region names directly, whereas an interface
  // can reserve those names with '$'. Never reorder slots by spelling.
  function recordParameters(provider:string,def:SymbolDef){
    const regions=def.recordRegions,types=def.parameters??[];
    if(!regions?.length||def.kind!=="struct"||def.expansion||def.sharedName||def.external||def.foreign)return false;
    let ts=rustTokens(provider,false);
    if(ts.includes("`"))return false;
    for(const segment of def.owner.inline){
      let inner:string[]|undefined;
      for(let i=0;i<ts.length;i++){
        if(["{","(","["].includes(ts[i])){i=groupEnd(ts,i)-1;continue;}
        if(ts[i]!=="export"||ts[i+1]!=="namespace"||ts[i+2]!==tsName(segment))continue;
        if(inner||ts[i+3]!=="{")return false;
        inner=ts.slice(i+4,groupEnd(ts,i+3)-1);
      }
      if(!inner)return false;
      ts=inner;
    }
    let found=false;
    for(let i=0;i<ts.length;i++){
      if(["{","(","["].includes(ts[i])){i=groupEnd(ts,i)-1;continue;}
      if(ts[i]!=="export"||ts[i+2]!==def.name)continue;
      const kind=ts[i+1];
      if(kind!=="type"&&kind!=="interface"&&kind!=="class")continue;
      if(found||ts[i+3]!=="<"||kind==="class"&&!hasRuntimeExport(provider,tsName(def.owner.inline[0]??def.name)))return false;
      let pos=i+4;
      const seen=new Set<string>();
      for(const [n,name] of [...regions,...types].entries()){
        if(n&&ts[pos++]!==",")return false;
        const escaped=n<regions.length&&ts[pos]==="$";
        if(escaped)pos++;
        const local=(escaped?"$":"")+name;
        if(ts[pos++]!==name||tsName(local)!==local||seen.has(local))return false;
        seen.add(local);
      }
      if(ts[pos++]!==">"||kind==="type"&&ts[pos++]!=="="||ts[pos]!=="{")return false;
      found=true;
    }
    return found;
  }
  // Even with a same-named method dictionary, a tagged union is its
  // own type. No synthetic FooValue exists in such modules.
  function variantAlias(ts:string|undefined,def:SymbolDef){
    return ts!==undefined&&def.kind==="enum"&&!def.unitOnly&&!def.parameters?.length&&!def.lifetimes&&
      recordHeader(ts,"export type "+def.name+" = Variant<{");
  }
  // An exported data union is already the value type. The Rust tuple
  // syntax alone does not imply a TS constructor exists at runtime.
  function dataAlias(ts:string|undefined,def:SymbolDef){
    return ts!==undefined&&def.kind==="enum"&&!def.unitOnly&&!def.parameters?.length&&!def.lifetimes&&
      !hasRuntimeExport(ts,def.name)&&recordHeader(ts,"export type "+def.name+" =");
  }
  function verifiedSharedExports(def:SymbolDef,full:string){
    return (def.kind==="enum"||def.kind==="struct")&&def.vis==="pub"&&!def.sharedName&&!def.expansion&&
      !def.generated&&!def.inferred&&!def.foreign&&!def.parameters?.length&&!def.lifetimes&&
      (def.kind==="struct"&&!!def.expandedRecord&&pointerProvider(recordScope(def.owner),def.expandedRecord,def.name,full,recordHeader)||
       levelExport(recordScope(def.owner),def.name,full,recordHeader)||
       def.kind==="enum"&&packedExport(recordScope(def.owner),def.name,full,recordHeader));
  }
  // Tuple structs may carry their constructor and their type through
  // separate exports. Check the public payload and the erased lifetime
  // slots before linking grouped or qualified type imports to this pair.
  function verifiedTupleExports(def:SymbolDef,full:string){
    if(def.kind!=="struct"||def.vis!=="pub"||def.sharedName||def.expansion||def.foreign||
       def.external||def.parameters?.length||def.owner.localMacros.has(def.name)||!hasRuntimeExport(full,def.name))return false;
    const tuple=tupleExports(recordScope(def.owner),def.name);
    return !!tuple&&(def.lifetimes??0)===tuple.lifetimes&&tuple.headers.every(h=>recordHeader(full,h));
  }
  // An opaque declaration may have been replaced by its complete,
  // concrete class. Verify the scalar fields or preserve the bound Idx
  // parameter intact. In particular, never allocate a second nominal type
  // for the same Rust struct when its implementation becomes available.
  // A constructor parameter property and a public field can represent
  // the same Rust integer field. Only link the complete ordered shape.
  // A renamed import (including one that reuses a primitive name) is not
  // evidence that it still has the original width.
  function integerConstructor(owner:RecordScope,r:string[],full:string){
    if(r[0]!=="struct"||r[2]!=="{"||r.at(-1)!=="}"||tsName(r[1])!==r[1])return false;
    const fields=new Set<string>(),widths=new Set<string>();
    const params:string[]=[];
    for(let i=3;i<r.length-1;){
      const name=r[i+1],ty=r[i+3];
      if(r[i]!=="pub"||!identifierToken(name)||tsName(name)!==name||r[i+2]!==":"||
        !/^[iu](8|16|32|64|128)$/.test(ty)||!owner.primitive(ty)||fields.has(name))return false;
      if(fields.size)params.push(",");
      params.push("public",name,":",ty);
      widths.add(ty);
      fields.add(name);
      i+=4;
      if(i<r.length-1&&r[i++]!==",")return false;
    }
    if(!params.length||!recordHeader(full,"export class "+r[1]))return false;
    const tokens=rustTokens(full,false),bound=new Set<string>();
    let found=false;
    for(let i=0;i<tokens.length;i++){
      if(tokens[i]==="import"){
        const open=i+(tokens[i+1]==="type"?2:1);
        if(tokens[open]!=="{")continue;
        const end=groupEnd(tokens,open);
        if(tokens[end]!=="from")return false;
        for(let j=open+1;j<end-1;){
          if(tokens[j]==="type")j++;
          const id=tokens[j++];
          let local=id;
          if(tokens[j]==="as"){j++;local=tokens[j++];}
          if(widths.has(local)){
            const from=tokens[end+1];
            // The interval adapter reexports just these two integer types.
            const primitive=from===JSON.stringify(compatSpecifier)||
              (from===JSON.stringify(nicheSpecifier)&&(id==="u64"||id==="usize"))||
              (from===JSON.stringify(intervalCompatSpecifier)&&(id==="u128"||id==="i128"));
            if(id!==local||bound.has(local)||!primitive)return false;
            bound.add(local);
          }
          if(j<end-1&&tokens[j++]!==",")return false;
        }
      }
      if(tokens[i]==="export"&&tokens[i+1]==="class"&&tokens[i+2]===r[1]){
        const prefix=["{","constructor","(",...params,")","{","}"];
        if(found||!prefix.every((t,j)=>t===tokens[i+3+j]))return false;
        found=true;
      }
      if(["(","[","{"].includes(tokens[i]))i=groupEnd(tokens,i)-1;
    }
    return found&&bound.size===widths.size;
  }
  // A translated record may use parameter properties and validate the
  // arguments in its constructor. A type-only import needs the declared
  // fields and their resolved types, never a call to the constructor.
  function readonlyConstructor(owner:RecordScope,r:string[],full:string){
    if(r[0]!=="struct"||r[2]!=="{"||r.at(-1)!=="}"||tsName(r[1])!==r[1])return false;
    const fields=new Set<string>(),params:string[]=[];
    for(let i=3;i<r.length-1;){
      const key=r[i+1];
      if(r[i]!=="pub"||!identifierToken(key)||tsName(key)!==key||fields.has(key)||r[i+2]!==":")return false;
      fields.add(key);
      i+=3;
      const path=[r[i++]];
      while(r[i]==="::"){i++;path.push(r[i++]);}
      if(!path.every(id=>identifierToken(id)&&tsName(id)===id))return false;
      const binding=owner.find(path);
      if(!binding||!["struct","enum","type"].includes(binding.kind))return false;
      if(params.length)params.push(",");
      params.push("public","readonly",key,":",...path.flatMap((id,j)=>j?[".",id]:[id]));
      if(i<r.length-1&&r[i++]!==",")return false;
    }
    if(!params.length||!recordHeader(full,"export class "+r[1]))return false;
    const tokens=rustTokens(full,false);
    const head=["export","class",r[1],"{","constructor","(",...params,")","{"];
    let found=false;
    for(let i=0;i<tokens.length;i++){
      if(tokens[i]==="export"&&tokens[i+1]==="class"&&tokens[i+2]===r[1]){
        if(found||!head.every((t,j)=>tokens[i+j]===t))return false;
        found=true;
      }
      if(["(","[","{"].includes(tokens[i]))i=groupEnd(tokens,i)-1;
    }
    return found;
  }
  function verifiedRecordClass(def:SymbolDef,full:string){
    if(def.kind!=="struct"||def.vis!=="pub"||def.sharedName||def.expansion||def.foreign||
        def.external||def.lifetimes||def.owner.localMacros.has(def.name)||!hasRuntimeExport(full,def.name))return false;
    const owner=recordScope(def.owner),d=owner.source().items.get(def.name);
    if(!d||d.vis!=="pub")return false;
    const r=d.row.slice(d.start);
    if(r[2]==="{"){
      // A single unsigned field may have a same-named table of inherent
      // methods. Verify both exports before sharing the concrete type.
      if(r.length===8&&identifierToken(r[3])&&r[4]===":"&&(r[5]==="u64"||r[5]==="u128")&&
        owner.primitive(r[5])&&r[6]===","&&r[7]==="}"&&
        recordHeader(full,"export type "+def.name+" = { "+r[3]+": "+r[5]+", }")&&
        recordHeader(full,"export const "+def.name+" = impl."+def.name+"({"))return true;
      if(integerConstructor(owner,r,full)||readonlyConstructor(owner,r,full))return true;
      const header=exportedComponents(owner,def.name,full.replace(/^\/\/ Generated by rc2ts\.\n/,""));
      return !!header&&recordHeader(full,header);
    }
    // A generated factory and its data interface share a name in TS.
    // Only link unchanged plain generics and fields, including nested
    // type applications. Ignore a trailing field separator on either side.
    const params=declaredTypes(def.owner).get(def.name);
    if(params?.length&&r[2]==="<"){
      const name=def.name+"<"+params.join(", ")+">",open=r.indexOf("{");
      if(r.slice(1,open).join("")===name.replaceAll(" ","")&&r.at(-1)==="}"&&
        recordHeader(full,"export interface "+name+" {")){
        const fields=r.slice(open+1,-1);
        if(fields.at(-1)===",")fields.pop();
        if(!fields.length||fields.some(t=>!identifierToken(t)&&!["<",">",",",":"].includes(t)))return false;
        const ts=rustTokens(full,false);
        let matched=false;
        for(let i=0;i<ts.length;i++){
          if(["(","{","["].includes(ts[i])){i=groupEnd(ts,i)-1;continue;}
          if(ts[i]!=="export"||ts[i+1]!=="interface"||ts[i+2]!==def.name)continue;
          if(matched)return false;
          const start=i+1+open;
          if(!r.slice(1,open+1).every((t,j)=>ts[i+2+j]===t))return false;
          const row=ts.slice(start+1,groupEnd(ts,start)-1);
          if(row.at(-1)===";"||row.at(-1)===",")row.pop();
          let depth=0;
          matched=fields.length===row.length&&fields.every((t,j)=>{
            if(t==="<")depth++;
            if(t===">")depth--;
            return t===row[j]||t===","&&depth===0&&row[j]===";";
          });
          if(!matched)return false;
        }
        return matched;
      }
    }
    if(r[0]!=="struct"||r[1]!==def.name||r[2]!=="<"||tsName(r[3])!==r[3]||
      r[4]!==":"||r[6]!==">"||r[7]!=="{")return false;
    const param=r[3],bound=r[5],b=owner.find([bound]);
    if(b?.kind!=="trait"||b.owner.id+"::"+b.name!=="rustc_index::idx::Idx"||
      !recordHeader(full,"export class "+def.name+"<"+param+" extends "+bound+"> {"))return false;
    const tokens=rustTokens(full,false);
    for(let i=0;i<tokens.length;i++){
      if(tokens[i]==="import"&&tokens[i+1]==="{"){
        const end=groupEnd(tokens,i+1);
        if(tokens[end]==="from"&&tokens[end+1]===JSON.stringify(collectionsSpecifier)){
          for(let j=i+2;j<end-1;j++)if(tokens[j]==="Index"&&tokens[j+1]==="as"&&tokens[j+2]===bound&&
            (j===i+2||tokens[j-1]===",")&&[",","}"].includes(tokens[j+3]))return true;
        }
      }
      if(["(","{","["].includes(tokens[i]))i=groupEnd(tokens,i)-1;
    }
    return false;
  }
  function hasExport(ts:string,def:SymbolDef,load?:(dep:string)=>string|undefined) {
    const name=def.name;
    if (!/^\w+$/.test(name)) return false;
    const declaration=(kind:string)=>new RegExp("^export "+kind+" "+name+"\\b","m").test(ts);
    if (def.kind==="type") return declaration("type");
    if (def.plainBounds) return ts.split("\n").includes("export type "+name+" = "+def.plainBounds.join(" & ")+";");
    if (def.compositeAlias) {
      if (!load || def.owner.inline.length || !declaration("type")) return false;
      // Rebuild the contract in its defining Rust scope. Use isolated
      // registries so checking an old provider cannot publish new paths.
      const file=def.owner.file,{region,body}=def.compositeAlias;
      const check=createResolver(file,target(file),load,true,generatedImports(out,"type:"),packageTypes(out));
      try {
        const alias=check.compositeAlias?.(name,region,body,def.owner.uses);
        if (!alias) return false;
        const lines=new Set(ts.split("\n"));
        return [alias.namespace,...alias.imports].every(line=>lines.has(line)) &&
          ("\n"+ts+"\n").includes("\n"+alias.code+"\n");
      } catch (error) {
        if (error instanceof SyntaxError) return false;
        throw error;
      }
    }
    if (def.traitAlias) {
      const {region,members}=def.traitAlias,lines=ts.split("\n");
      let bound:string|undefined;
      for (const id of members) {
        const member=def.owner.names.get(id);
        if (member?.kind!=="trait" || member.vis!=="pub" || member.lifetimes!==1 || member.traitAlias) return false;
        const head=lines.find(line=>line.startsWith("export abstract class "+id+"<") || line.startsWith("export type "+id+"<"));
        if (!head) return false;
        const extra=id+"Bounds";
        if (head.includes("Self extends Types & "+extra+"<")) {
          if (bound || !lines.some(line=>line.startsWith("export type "+extra+"<"))) return false;
          bound=extra;
        } else if (!head.includes("Self extends Types>")) return false;
      }
      return lines.includes(traitIntersection(name,region,members,bound));
    }
    if (def.kind==="trait") {
      if (declaration("abstract class") || declaration("interface") || ts.split("\n").some(line=>
          line.startsWith("export type "+name+"<") && line.endsWith("Self extends Types> = {"))) return true;
      if (!def.boundedTrait || !declaration("type") || def.owner.inline.length) return false;
      const file=def.owner.file;
      const check=createResolver(file,target(file),()=>undefined,true,generatedImports(out,"type:"),packageTypes(out));
      try { return matchesTraitType(ts,def.boundedTrait,def.owner.uses,check); }
      catch (error) {
        if (error instanceof SyntaxError) return false;
        throw error;
      }
    }
    if (def.kind==="struct" && !def.hasConstructor && !def.unitStruct) return declaration("(?:interface|declare class)");
    // A type alias, ambient declaration or text inside a template cannot
    // satisfy a value import. Ask Bun which exports survive TS erasure.
    if (!hasRuntimeExport(ts,name)) return false;
    if (def.kind==="fn") {
      // functionItem also emits zero-argument enum projections as constants.
      return declaration("function") ||
        new RegExp("^export const "+name+" = \\(\\): (\\w+(?:\\.\\w+)+) => \\1\\.\\w+;$","m").test(ts);
    }
    if (def.kind==="struct" && def.hasConstructor && ts.includes("export type "+name+" = Self")
        && verifiedTupleExports(def,ts)) return true;
    if (def.kind==="struct") return declaration(def.unitStruct ? "class" : "(?:abstract )?class");
    if (def.stringSource) return declaration("const");
    if (def.choice) {
      const code=(s:string)=>s.split("\n").filter(line=>!line.trimStart().startsWith("//")).join("\n");
      return ("\n"+code(ts)+"\n").includes("\n"+code(def.choice.code)+"\n");
    }
    if (def.kind==="enum" && def.layout==="tuple") return new RegExp("^export const "+name+" = \\{","m").test(ts);
    if (def.kind==="enum" && def.layout==="mixed") return declaration("const") && declaration("type");
    if (def.enumMethods) return declaration("const") &&
      ts.split("\n").some(line=>line.startsWith("export class "+name+"Value extends Enum<typeof "+name+">"));
    if (def.kind==="enum" && def.layout==="payload" && def.lifetimes)
      return declaration("enum") && ts.split("\n").some(line=>line.startsWith("export type "+name+"Value<"));
    return declaration(def.kind);
  }

  function projectableType(def:SymbolDef) {
    return def.vis==="pub" && !def.sharedName && !def.owner.localMacros.has(def.name) &&
      !!def.parameters && !def.generated && !def.inferred && !def.expansion &&
      !def.foreign && !def.external && !def.hasConstructor &&
      (def.namedStruct || (def.braced && !!def.genericHeader) || (def.kind==="type" && !def.applied && !def.dynamicBounds && !def.regionAlias));
  }

  // A generated module can retain Rust lifetimes as TS type parameters.
  // The ordinary use resolver erases those lifetime arguments. Keep the
  // real record identity and allow both callers through the same facade.
  function recordProjection(ts:string,def:SymbolDef) {
    if (def.kind!=="struct" || !def.namedStruct || def.parameters?.length ||
        !/^\w+$/.test(def.name) || hasRuntimeExport(ts,def.name)) return;
    const header="export interface "+def.name;
    const match=ts.split("\n").find(line=>line.startsWith(header) && /[< ]/.test(line[header.length]))?.slice(header.length)
      .match(/^(?:<(\$\w+(?:, *\$\w+)*)>)? *\{$/);
    if (!match || !recordHeader(ts,header+match[0])) return;
    const params=match[1]?.split(/, */) ?? [];
    if (params.length && params.length!==def.lifetimes) return;
    return params;
  }

  function projectableUnit(def:SymbolDef) {
    return def.vis==="pub"&&!!def.enumBody&&ordinaryUnit(def);
  }
  function ordinaryUnit(def:SymbolDef) {
    return def.kind==="enum" && def.unitOnly &&
      def.parameters?.length===0 && !def.lifetimes && !def.sharedName && !def.owner.localMacros.has(def.name) &&
      !def.generated && !def.inferred && !def.expansion && !def.external;
  }

  function completeExports(ts:string,bindings:ReadonlyMap<string,{item:Resolved}>) {
    // Bun scans runtime exports. Generated type-only declarations are
    // erased, so check them separately and decline indirect TS exports.
    if (/^export\s+(?:\*|\{|default\b|type\s+\{)/m.test(ts)) return false;
    const values=new Set(new Bun.Transpiler({loader:"ts"}).scan(ts).exports);
    const types=new Set([...ts.matchAll(/^export (?:type|interface|declare class) (\w+)/gm)].map(m=>m[1]));
    const names=new Set([...values,...types]);
    if (names.size!==bindings.size) return false;
    for (const [name,{item}] of bindings) {
      if (!names.has(name) || (!values.has(name) && !["struct","type","trait"].includes(item.def.kind))) return false;
    }
    return true;
  }

  function resolver(file: string, dest: string, load: (dep: string, probe?:"type-only") => string | undefined,
                    aliases = false): ResolveUse {
    return createResolver(file,dest,load,aliases,typePaths,externalTypes,undefined,undefined,moduleAliases);
  }

  function createResolver(file:string,dest:string,load:(dep:string,probe?:"type-only")=>string|undefined,aliases:boolean,
                          typePaths:ReturnType<typeof generatedImports>,externalTypes:ReturnType<typeof packageTypes>,aliasScope?:Scope,dynamic?:SymbolDef,
                          publishedModules?:typeof moduleAliases):ResolveUse {
    // Register transitive declaration files for each consumer, even when a
    // previous consumer has already rendered the shared declaration body.
    const registered=new Set<Scope>();
    function deriveType(provider:Crate,alias?:string){
      return derivePaths.request(resolve(file),provider.name,target(provider.entry).replace(/\.ts$/,".derive.d.ts"),()=>{
        const names=[...provider.macros.values()].filter(def=>def.derive).map(def=>def.name).sort();
        return "// Rust derive identities only. No runtime implementation.\n"+names.map(name=>
          "export type "+name+" = { readonly derive: "+JSON.stringify(provider.name+"::"+name)+" };").join("\n")+"\n";
      },alias);
    }
    function requestTypes(provider:Scope,types:Map<string,string[]>,name:string,alias?:string) {
      const output=target(provider.file).replace(/\.ts$/,".types.d.ts");
      const spec=typePaths.request(resolve(file),name,output,()=>compilerTypes(provider,types),alias);
      if (!registered.has(provider)) {
        registered.add(provider);
        for (const id of types.keys()) {
          const def=provider.names.get(id)!;
          if (!def.genericFields) continue;
          for (const field of genericFields(def).values()) {
            if (!("definition" in field)) continue;
            const dep=field.definition.owner;
            if (!registered.has(dep)) requestTypes(dep,declaredTypes(dep),rustPath(dep,field.definition.name));
          }
        }
      }
      return spec;
    }
    function provideEnum(def:SymbolDef,key:string,body:string[]|undefined,shape:TupleShape|undefined):string {
      const via=def.owner;
      const indexed=indexEnum(def);
      const base=target(via.file).replace(/\.ts$/,"."+[...via.inline,def.name].join("."));
      const output=indexed || shape ? join(base,basename(base)+".enum.ts") : base+".enum.ts";
      let projection:ReturnType<typeof indexedTuple>|undefined;
      if (indexed) {
        const types=new Map<string,{name:string;spec:string}>();
        for (const [id,payload] of indexed.types) {
          if (payload) {
            const {record,index}=payload;
            types.set(id,{name:record.name,spec:indexProvider(file,record,index,"named").spec});
          } else {
            runtimeCompatUsers.add(resolve(file));
            types.set(id,{name:id,spec:compatSpecifier});
          }
        }
        projection=indexedTuple(def.name,indexed.items,types,key,body!);
        const helper=projection.helper;
        dependencyPaths.request(resolve(file),rustPath(via,def.name)+"::tuple",join(base,"tuple.ts"),()=>helper);
      }
      if (shape) {
        const imports:string[]=[];
        const input=def.genericTuple!,compact=shape.named?.code??compactShape(input,shape.code);
        if(shape.named)imports.push(...shape.named.aliases);
        const context=compact && contextFields(input);
        for (const [local,dep] of shape.deps) {
          const id=rustPath(dep.owner,dep.name),binding=local===dep.name ? local : dep.name+" as "+local;
          if (indexEnum(dep)) {
            const spec=provideEnum(dep,id,dep.enumBody,undefined);
            if (!spec) throw new SyntaxError("無法載入列舉欄位 "+id);
            runtimeCompatUsers.add(resolve(file));
            imports.push(`export type ${local} = import("${compatSpecifier}").Variant<typeof import("${spec}").${dep.name}>;`);
            continue;
          }
          const types=declaredTypes(dep.owner);
          const spec=dep.unitOnly ? ordinalSpec(dep) : types.has(dep.name) && requestTypes(dep.owner,types,id);
          if (!spec) throw new SyntaxError("無法載入泛型欄位 "+id);
          if (context) {
            const args=dep.parameters!.slice(1).map((_,i)=>", T"+i).join("");
            imports.push(`export type ${local}<I extends ${input.bound}${args}> = import("${spec}").${dep.name}<$Context<I>${args}>;`);
          } else imports.push(`export type { ${binding} } from "${spec}";`);
        }
        const group=compact && !shape.deps.size ? sharedFields(input,[...via.names.values()].flatMap(sibling=>{
          const other=sibling.genericTuple;
          if (sibling.owner!==via || !other || other.bound!==input.bound) return [];
          const verified=genericShape(sibling);
          return verified && !verified.deps.size && compactShape(other,verified.code) ? [other] : [];
        })) : undefined;
        checkSimilarity(key,group?.source ?? shape.named?.source ?? input.source,group?.code ?? compact ?? shape.code);
        const directory=group ? target(via.file).replace(/\.ts$/,"."+input.bound+".fields") : base;
        const fields=compact ? join(directory,"fields.ts") : output;
        const companion=join(base,compact && shape.deps.size ? "ty.ts" : "types.ts");
        const helper=tupleConstructors(input,modulePath(companion,fields),imports,!!compact);
        dependencyPaths.request(resolve(file),rustPath(via,def.name)+"::fields",companion,()=>helper);
        if (compact) {
          if (group) {
            const shared=rustPath(via,input.bound)+"::@fields";
            dependencyPaths.request(resolve(file),shared,fields,()=>group.code);
            dependencyPaths.request(resolve(file),shared+"::trait",join(directory,"ty.ts"),()=>group.trait);
          } else dependencyPaths.request(resolve(file),rustPath(via,def.name)+"::slots",fields,()=>compact);
          return enumPaths.request(resolve(file),key,output,()=>`export { ${def.name} } from "${modulePath(output,companion)}";\n`);
        }
      }
      return enumPaths.request(resolve(file),key,output,()=>{
        if (shape) return shape.code;
        if (projection) return projection.code;
        if (!body) throw new SyntaxError("缺少列舉內容 "+key);
        if (def.unitOnly) return projectUnit(def,body,key);
        if (def.expandedEnum) return macroEnum(def.name,body,key,path=>staticCow(via,path));
        return projectScalar(def,key);
      });
    }
    function canProjectAlias(def:SymbolDef) {
      const ts=load(def.owner.file);
      if (ts===undefined) return true;
      if (!def.applied || !def.aliasHeader) return false;
      const spec="type:"+rustPath(def.owner,def.name)+"::applied";
      return recordHeader(ts,def.aliasHeader+`import("${spec}").${def.name}<$${def.applied.region}>;`);
    }
    function appliedType(def:SymbolDef,runtime=false) {
      const a=def.applied;
      if (!a || !managed || !aliases || def.owner.inline.length || def.owner.crate.sourceRoot!==root) return;
      const ref=follow(def.owner,[a.module,a.name]),ctx=follow(def.owner,[a.context]);
      if (!ref || ref.variant || !visible(ref,def.owner) || !ctx || ctx.variant || !visible(ctx,def.owner)) return;
      const en=ref.def,context=ctx.def,shape=genericShape(en);
      if (!shape || !en.genericTuple || en.name!==a.name || context.kind!=="struct" ||
          context.lifetimes!==1 || context.parameters?.length!==0 || context.owner.crate.sourceRoot!==root ||
          context.owner.inline.length || context.vis!=="pub" || load(en.owner.file)!==undefined) return;
      const trait=follow(en.owner,[en.genericTuple.bound])!.def;
      const scopes=[context.owner,...context.owner.modules.map(m=>child(context.owner,m.name))];
      const matches=[];
      for (const owner of scopes) if (owner) for (const impl of owner.slotImpls ?? []) {
        if (follow(owner,[impl.trait])?.def===trait && follow(owner,[impl.context])?.def===context)
          matches.push({owner,impl});
      }
      if (matches.length!==1) return;
      const {owner,impl}=matches[0],region="$"+a.region;
      const deps=new Map<SymbolDef,string>();
      function fieldRef(t:SymbolDef) {
        const key=rustPath(t.owner,t.name);
        deps.set(t,key);
        return `import("type:${key}").${t.name}`;
      }
      const fields:string[]=[];
      for (const slot of en.genericTuple.slots) {
        const tokens=impl.fields.get(slot);
        if (!tokens) return;
        const ty=slotType(tokens,impl.region,(path,arity,lifetime)=>{
          const item=follow(owner,path),t=item?.def;
          if (!item || !t || item.variant || !visible(item,owner) || t.owner.crate.sourceRoot!==root ||
              t.owner.inline.length || t.parameters?.length!==arity || (t.lifetimes ?? 0)!==Number(lifetime) ||
              !declaredTypes(t.owner).has(t.name) || t===def) return;
          return fieldRef(t)+(lifetime ? "<"+region+">" : "");
        });
        if (!ty) return;
        fields.push(`    readonly ${slot}: ${ty};`);
      }
      const key=rustPath(def.owner,def.name)+"::applied";
      const declaration=`export type ${def.name}<${region} = unknown> = ${a.module}.${a.name}<${a.context}<${region}>>;`;
      checkSimilarity(key,a.source,declaration);
      const spec=provideEnum(en,rustPath(en.owner,en.name),undefined,shape);
      const base=fieldRef(context);
      if (contextFields(en.genericTuple) && (shape.named||compactShape(en.genericTuple,shape.code)))
        fields.unshift(`    readonly $context: ${base}<${region}>;`);
      for (const [t,id] of deps) requestTypes(t.owner,declaredTypes(t.owner),id);
      const output=target(def.owner.file).replace(/\.ts$/,"."+def.name+(runtime ? ".enum.ts" : ".applied.d.ts"));
      return (runtime ? enumPaths : typePaths).request(resolve(file),runtime ? rustPath(def.owner,def.name) : key,output,()=>[
        `import ${runtime ? "" : "type "}* as ${a.module} from "${spec}";`,
        ...(runtime ? [`export const ${def.name} = ${a.module}.${a.name};`] : []),
        `type ${a.context}<${region}> = ${base}<${region}> & {`,...fields,"};",declaration,"",
      ].join("\n"));
    }
    function moduleName(scope:Scope,name:string) {
      const kind=scope.names.get(name)?.kind;
      return kind && ["fn","const","static"].includes(kind) ? "$"+name : tsName(name);
    }
    function packageModule(via:Scope,pkg:string) {
      const name=via.crate.name;
      const versions=usedPackages.get(name);
      if (!via.parent && standardCrate(via.crate) && !versions && crates.get(name)===via.crate &&
          (!priorPaths?.[name] || priorPaths[name][0]==="./@deps/"+pkg+"/"+name+".exports.d.ts")) return name;
      const base=versions?.size===1 && versions.has(via.crate.sourceRoot) && !crates.has(name) ? name : pkg;
      return [base,...rustPath(via).split("::").slice(1)].join("/");
    }
    // Supplying the locked sources turns an opaque external into a real
    // definition. Match the provider and its public API, even via a facade.
    function compatPath(def:SymbolDef):string|undefined {
      if (def.external) return def.external.join("::");
      if (def.foreign || def.generated || def.inferred) return;
      const crate=def.owner.crate;
      if (standardCrate(crate)) {
        if (def.kind!=="struct" || def.name!=="Chars" || !["std","core"].includes(crate.name)) return;
        const str=lookup(rootScope(crate),"str",new Set(),true);
        if (str && member(str,"Chars",new Set())?.def===def) return crate.name+"::str::Chars";
        return;
      }
      if (!compatBindings.has(crate.name) ||
          !packages.get(crate.name.replaceAll("_","-"))?.some(p=>p.dir===crate.sourceRoot)) return;
      if (def.module===rootScope(crate)) return crate.name;
      if (crate.name==="unicode_properties" && def.kind==="trait" && def.name==="UnicodeEmoji" &&
          lookup(rootScope(crate),def.name,new Set())?.def===def) return crate.name+"::"+def.name;
    }
    function atomicBinding(item:Resolved) {
      const {def}=item;
      if (def.foreign || def.generated || (def.external && def.owner.crate.conditional?.has(def.external[0]))) return;
      const path=def.external?.join("::") ??
        (standardCrate(def.owner.crate) ? rustPath(def.owner,def.name) : "");
      const match=/^(?:std|core)::sync::atomic::(AtomicU64|Ordering)(?:::(\w+))?$/.exec(path);
      if (!match) return;
      const variant=item.variant ?? match[2];
      if (variant) return match[1]==="Ordering" && atomicOrders.includes(variant) ? "Ordering."+variant : undefined;
      if (match[1]==="AtomicU64" && !flags.has("target_has_atomic=64")) return;
      return match[1];
    }
    function externalEnum(item:Resolved,record:boolean) {
      const def=item.def, provider=def.owner;
      const standard=standardCrate(provider.crate);
      if (standard && (!standardCrate(item.via.crate) || !def.unitOnly)) return;
      const pkg=standard ? "sysroot-"+provider.crate.name : packageRoots.get(provider.crate.sourceRoot);
      if (!pkg || !aliases || !managed || def.vis!=="pub" || !def.enumBody || def.expansion || def.generated ||
          def.foreign || def.inferred || def.external || def.kind!=="enum") return;
      const path=rustPath(provider,def.name).split("::").slice(1);
      if (!/^[\w.+-]+$/.test(pkg) || !path.every(part=>/^[A-Za-z_]\w*$/.test(part))) return;
      // Preserve a package's public reexport path without exposing its
      // private module layout. All aliases still load one canonical file.
      const route=!standard && item.via.crate===provider.crate
        ? rustPath(item.via,item.name.split(".")[0]).split("::").slice(1) : path;
      const key=[pkg,...route].join("::");
      if(standard&&key==="sysroot-core::cmp::Ordering"&&def.langAttrs&&
         comparisonOrdering(def.langAttrs,def.enumBody))return collectionsSpecifier;
      const output=join(out,"@deps",pkg,...path)+".ts";
      const spec=record ? dependencyPaths.request(resolve(file),key,output,()=>packageEnum(def.name,def.enumBody!,key)) : "dep:"+key;
      return spec;
    }
    function packageType(item:Resolved,arities?:ReadonlySet<number>,traitObject=false) {
      const {def,via}=item;
      const provider=def.owner;
      const standard=standardCrate(provider.crate) && standardCrate(via.crate);
      const pkg=standard ? "sysroot-"+provider.crate.name : packageRoots.get(provider.crate.sourceRoot);
      const parameters=def.parameters ?? def.explicitParameters;
      if (!aliases || !managed || !pkg || (!standard && (via.crate!==provider.crate || item.route)) || item.variant ||
          !(["struct","type"].includes(def.kind) || (def.kind==="enum" && (standard || !!def.lifetimes)) ||
            (traitObject && standard && def.kind==="trait")) || def.vis!=="pub" || item.vis!=="pub" || def.foreign || def.inferred ||
          // Explicit OUT_DIR sources provide a complete struct declaration.
          // Published evidence and inferred names cannot authorize TS output.
          (def.generated && (def.published || def.kind!=="struct")) || def.external || def.expansion || !parameters) return;
      // A bare default such as the allocator in Vec<T, A = Global> must
      // share the very same declaration as an explicit type argument.
      const defaults=new Map<string,string>();
      if (standard && def.defaults) for (const id of [...parameters].reverse()) {
        const name=def.defaults.get(id);
        if (!name || parameters.includes(name)) break;
        const target=lookup(provider,name,new Set())?.def;
        if (!target || !standardCrate(target.owner.crate) || target.parameters?.length!==0 ||
            target.vis!=="pub" || target.kind!=="struct" || target.lifetimes || target.inferred ||
            target.generated || target.expansion || target.foreign || tsName(target.name)!==target.name) break;
        const pkg="sysroot-"+target.owner.crate.name;
        const path=rustPath(target.owner,target.name).split("::").slice(1);
        const key=[pkg,...path].join("::");
        const source=typePaths.request(resolve(file),key,join(out,"@deps",pkg,...path)+".types.d.ts",()=>
          opaqueDeclarations(key.slice(0,key.lastIndexOf("::")),new Map([[target.name,[]]])));
        defaults.set(id,"import("+JSON.stringify(source)+")."+target.name);
      }
      const minimum=parameters.length-defaults.size;
      if (arities && [...arities].some(arity=>arity<minimum || arity>parameters.length))
        throw new BindingConflict("無法確認套件型別參數 "+item.name);
      const path=rustPath(provider,def.name).split("::").slice(1);
      const route=rustPath(via).split("::").slice(1);
      // Module names occur only in path strings. Reserve TS binding checks
      // for identifiers emitted in declarations, including the original name.
      if (!/^[\w.+-]+$/.test(pkg) || ![...path.slice(0,-1),...route].every(identifierToken) ||
          ![def.name,item.name,...parameters].every(id=>/^[A-Za-z_]\w*$/.test(id) && tsName(id)===id))
        throw new SyntaxError("不支援的套件型別名稱 "+item.name);
      const surface=standard ? "sysroot-"+via.crate.name : pkg;
      const spec=packageModule(via,surface);
      const key=[pkg,...path].join("::");
      const target=join(out,"@deps",pkg,...path)+".types.d.ts";
      // A type-only use must share the enum imported by a value user.
      // Payloads and unsupported expressions can still be opaque types.
      let numeric:string|undefined;
      if (standard && def.unitOnly && !atomicBinding(item)) {
        try { numeric=externalEnum(item,true); }
        catch (error) {
          if (!(error instanceof SyntaxError) || !error.message.startsWith("外部列舉 ")) throw error;
        }
      }
      // Native std::path::PathBuf carries the complete OS byte sequence.
      // Check the declaration before using its host representation.
      let ownedPath=false;
      if(standard&&key==="sysroot-std::path::PathBuf"&&def.kind==="struct"&&!parameters.length&&!def.lifetimes){
        const row=configure(rustTokens(readFileSync(provider.file,"utf8")),provider.crate.cfg);
        const struct=row.findIndex((t,i)=>t==="struct"&&row[i+1]===def.name);
        ownedPath=struct>0&&row[struct-1]==="pub"&&row.slice(struct,struct+8).join(" ")==="struct PathBuf { inner : OsString , }";
      }
      const source=numeric ?? typePaths.request(resolve(file),key,target,()=>opaqueDeclarations(
        key.slice(0,key.lastIndexOf("::")),new Map([[def.name,parameters]]),undefined,defaults,()=>def.lifetimes ?? 0,
        ownedPath?()=>'import("@rc2ts/host").OwnedPath':undefined));
      externalTypes.request(resolve(file),{module:spec,pkg:surface,source,name:def.name,local:item.name});
      return {spec,arity:parameters.length,minimum,lifetimes:def.lifetimes ?? 0};
    }
    // Keep defaulted parameters in a separate declaration. Resolve each
    // default in the defining module, including imports from its parent.
    function defaultedType(def:SymbolDef,alias?:string) {
      const params=def.explicitParameters;
      if (!params || (!def.defaults && !def.appliedDefaults) || def.owner.crate.sourceRoot!==root || def.lifetimes ||
          def.owner.inline.length || def.vis!=="pub" || def.generated || def.foreign || def.expansion ||
          def.inferred || def.external || [def.name,...params].some(n=>tsName(n)!==n) ||
          !["enum","struct"].includes(def.kind)) return;
      const defaults=new Map<string,string>();
      for (const id of [...params].reverse()) {
        const applied=def.appliedDefaults?.get(id);
        const name=def.defaults?.get(id);
        const item=applied ? follow(def.owner,applied.path) :
          name && !params.includes(name) ? lookup(def.owner,name,new Set()) : undefined;
        if (!item || item.variant || !visible(item,def.owner)) break;
        const dep=item.def;
        if (dep===def || dep.owner.crate.sourceRoot!==root || dep.owner.inline.length ||
            !(applied ? ["struct","enum","type"].includes(dep.kind) :
              dep.kind==="struct"||dep.kind==="enum"&&!dep.unitOnly) ||
            dep.vis!=="pub" || dep.parameters?.length!==(applied?.args.length ?? 0) || dep.lifetimes ||
            dep.generated || dep.inferred || dep.expansion || dep.foreign) break;
        const types=declaredTypes(dep.owner);
        if (!types.has(dep.name)) break;
        const spec=requestTypes(dep.owner,types,rustPath(dep.owner,dep.name));
        const args=applied ? "<"+applied.args.join(", ")+">" : "";
        defaults.set(id,"import("+JSON.stringify(spec)+")."+dep.name+args);
      }
      if (!defaults.size) return;
      const path=target(def.owner.file).replace(/\.ts$/,"."+def.name+".types.d.ts");
      const key=rustPath(def.owner,def.name);
      const spec=typePaths.request(resolve(file),key,path,()=>opaqueDeclarations(rustPath(def.owner),
        new Map([[def.name,params]]),undefined,defaults),alias);
      return {spec,arity:params.length,minimum:params.length-defaults.size,lifetimes:0};
    }
    // A compiler crate may expose types from several private modules or
    // other crates. Preserve definition identity across all public routes.
    function compilerType(item:Resolved,nestedRoute:boolean,route:"types"|"crate-types"|"public"="types") {
      const {def,via}=item;
      const provider=def.owner;
      // Forward only the resolved name. The declaration itself stays at
      // the defining module so all crate-local routes share one brand.
      const internal=route==="crate-types" && provider.crate===via.crate &&
        (provider===via || (item.vis==="crate" && !via.inline.length));
      // A crate-only reexport still uses the public definition's original
      // declaration file. Only its import path has narrower visibility.
      const restricted=internal && def.vis==="crate";
      const accessible=item.vis==="pub" || (internal && item.vis==="crate");
      if (item.variant || (item.route && !nestedRoute) || (!restricted && (def.vis!=="pub" || !accessible)) ||
          via.crate.sourceRoot!==root || provider.crate.sourceRoot!==root || provider.inline.length ||
          !(["struct","type"].includes(def.kind) || (def.kind==="enum" && !def.unitOnly)) ||
          tsName(item.name)!==item.name) return;
      // Retain the same type-only routes used before the implementation
      // was translated. The generated index type uses precisely the same
      // numeric brand. Tagged unions link to the implementation at write.
      const viaCode=load(via.file);
      const complete=provider===via&&viaCode!==undefined&&(
        variantAlias(viaCode,def)||def.kind==="struct"&&def.expansion&&indexType(def.name,def.expansion)&&
          viaCode.split("\n").some(line=>line.startsWith("export { ")&&line.endsWith(" }")&&
            line.slice(9,-2).split(", ").includes(def.name)));
      const shared=provider===via&&viaCode!==undefined&&verifiedSharedExports(def,viaCode);
      // A lifetime-only alias keeps its original type namespace even
      // when the defining module has been translated. Require its own
      // exported generic header, just as for a re-export below.
      const lifetimeAlias=provider===via&&viaCode!==undefined&&def.kind==="type"&&def.vis==="pub"&&
        !!def.lifetimes&&!def.parameters?.length&&def.aliasHeader&&recordHeader(viaCode,def.aliasHeader);
      if(!complete&&!shared&&!lifetimeAlias&&viaCode!==undefined)return;
      // A type re-export can refer back to the module being emitted.
      // Resolve that local brand from Rust without adding a runtime self-edge.
      // Generic enum ids can be copied by an alias while their own
      // implementation borrows that alias. The nominal id comes from
      // the declaration even if this defining module is still active.
      const enumIds=def.kind==="enum"&&def.parameters?.length===1&&aliasHeader(recordScope(provider),def.name);
      const existing=complete ? undefined : load(provider.file,provider.file===file||enumIds?"type-only":undefined);
      if (dataAlias(existing,def) || existing!==undefined && (verifiedTupleExports(def,existing)||
          (provider===via?shared:verifiedSharedExports(def,existing)))){
        const source=rustPath(provider,def.name);
        const spec=(route==="public" ? "" : route+"/")+rustPath(via).replaceAll("::","/");
        register(resolve(file),source,provider.file);
        externalTypes.request(resolve(file),{module:spec,pkg:"compiler",source,name:def.name,local:item.name});
        return {spec,compiler:true,arity:0,minimum:0,lifetimes:def.lifetimes??0};
      }
      if (existing!==undefined && !aggregateBrand(existing,()=>recordScope(provider),def.name) &&
          !aliasBrand(existing,()=>recordScope(provider),def.name) &&
          !(def.aliasHeader && (publicScope(provider) || !def.parameters?.length) &&
          recordHeader(existing,def.aliasHeader))) return;
      const types=declaredTypes(provider,restricted ? "crate" : "pub");
      const generic=defaultedType(def);
      const params=types.get(def.name);
      if (!params && !generic) return;
      const output=target(provider.file).replace(/\.ts$/,restricted ? ".crate.types.d.ts" : ".types.d.ts");
      const source=appliedType(def) ?? generic?.spec ?? (restricted ? typePaths.request(resolve(file),rustPath(provider,def.name),output,()=>
        opaqueDeclarations(rustPath(provider),types,undefined,undefined,
          id=>provider.names.get(id)?.lifetimes ?? 0)) : requestTypes(provider,types,rustPath(provider,def.name)));
      const spec=(route==="public" ? "" : route+"/")+rustPath(via).replaceAll("::","/");
      externalTypes.request(resolve(file),{module:spec,pkg:"compiler",source,name:def.name,local:item.name});
      return {spec,compiler:true,arity:generic?.arity ?? params!.length,minimum:generic?.minimum ?? params!.length,lifetimes:def.lifetimes ?? 0};
    }
    // Project read-only accessor traits using paths in their defining scope.
    // A supertrait may live in a different crate from both the trait and user.
    function accessorTrait(def:SymbolDef,seen=new Set<SymbolDef>()):string {
      const header=def.traitHeader;
      if (!header || seen.has(def) || def.owner.crate.sourceRoot!==root || def.owner.inline.length ||
          def.generated || def.inferred || def.expansion || tsName(def.name)!==def.name)
        throw new SyntaxError("無法確認父 trait "+def.name);
      seen.add(def);
      const {parent,region,body}=header;
      let base="";
      if (parent) {
        const sup=follow(def.owner,[parent]);
        if (!sup || !visible(sup,def.owner) || sup.def.lifetimes) throw new SyntaxError("無法確認父 trait "+parent);
        const spec=accessorTrait(sup.def,seen);
        base="import("+JSON.stringify(spec)+")."+sup.def.name;
      }
      const methods=new Map<string,string>();
      for (let i=0;i<body.length;) {
        const name=body[i+1];
        if (!name || tsName(name)!==name || methods.has(name) ||
            body.slice(i,i+7).join(" ")!=="fn "+name+" ( & self ) ->")
          throw new SyntaxError("未支援的父 trait 方法 "+def.name);
        i+=7;
        if (body[i]==="&") i++;
        const path=[body[i++]];
        while (body[i]==="::") { i++; path.push(body[i++]); }
        const result=follow(def.owner,path);
        const ref=result && visible(result,def.owner) && compilerType(reference(result.def),false);
        if (!ref || ref.arity || !result) throw new SyntaxError("無法確認父 trait 回傳型別 "+name);
        if (ref.lifetimes===1 && region && body.slice(i,i+4).join(" ")==="< ' "+region+" >") i+=4;
        else if (ref.lifetimes) throw new SyntaxError("無法確認父 trait 生命週期 "+name);
        if (body[i++]!==";") throw new SyntaxError("未支援的父 trait 方法 "+name);
        methods.set(name,"import("+JSON.stringify(ref.spec)+")."+result.def.name+(ref.lifetimes ? "<$"+region+">" : ""));
      }
      if (!methods.size) throw new SyntaxError("未支援空 trait "+def.name);
      const output=target(def.owner.file).replace(/\.ts$/,"."+def.name+".trait.d.ts");
      return typePaths.request(resolve(file),rustPath(def.owner,def.name),output,()=>
        "export type "+def.name+(region ? "<$"+region+">" : "")+" = "+
        (base ? base+" & " : "")+"{\n"+
        [...methods].map(([method,result])=>"    "+method+"(): "+result+";").join("\n")+"\n};\n");
    }
    // A type path can start with a module imported explicitly or through
    // a private glob. Check the resolved module again before erasing it.
    const packageModules=new Map<string,{source:Scope;spec:string}>();
    const tupleProviders=new Map<SymbolDef,string>();
    const qualifiedUnits=new Map<string,SymbolDef>();
    // A private module import can be backed by just the enum declarations
    // reached through it. Never substitute a partial module for other uses.
    type EnumView={via:Scope; members:Map<string,{def:SymbolDef;variant?:string}>};
    const enumModules=new Map<string,Map<string,EnumView>>();
    const macroTypes=new Map<SymbolDef,ReturnType<typeof macroEnumPattern>>();
    function typedMacro(def:SymbolDef) {
      if (!def.expandedEnum || def.layout!=="tuple") return;
      if (!macroTypes.has(def)) macroTypes.set(def,macroEnumPattern(def.name,def.expandedEnum,
        rustPath(def.owner,def.name),path=>staticCow(def.owner,path)));
      return macroTypes.get(def);
    }
    const appliedValues=new Map<string,SymbolDef>();
    const stringModules=new Map<string,{via:Scope;members:Map<string,SymbolDef>}>();
    const wholeModules=new Set<string>();
    function stringProvider(def:SymbolDef) {
      const id=rustPath(def.owner,def.name),source=def.stringSource!;
      const output=target(def.owner.file).replace(/\.ts$/,"."+def.name+".ts");
      return dependencyPaths.request(resolve(file),id,output,()=>{
        const code=translateItems(source,compatSpecifier);
        checkSimilarity(id,source,code);
        return code;
      });
    }
    const namespaceImports = new Map<string, string>();
    const anchoredModules=new Map<Scope,string>();
    const blockNamespaces=new WeakMap<Use[],Map<Scope,string>>();
    const constants=new Map<Scope,Map<string,IntegerLiteral>>();
    const qualifiedConstants=new Set<Scope>();
    function verifiedProvider(item:Resolved,ts:string,rustName:string,runtime=false) {
      const error=(item.def.kind==="fn" ? "無法確認函式轉送 " : item.def.kind==="struct" ? "無法確認結構轉送 " : "無法確認 trait 轉送 ")+rustName;
      let provider=ts,via=item.via,exported=item.name;
      const visited=new Set<Scope>();
      while (via!==item.def.owner) {
        // Check every Rust pub use and its emitted TS edge. Never follow
        // a filename supplied by the generated text itself.
        if (visited.has(via) || via.inline.length || via.crate.sourceRoot!==root)
          throw new BindingConflict(error);
        visited.add(via);
        const link=forwardingLink(via,exported,item.def,provider,aliases,load,runtime);
        if (!link || link.via.inline.length)
          throw new BindingConflict(error);
        via=link.via;
        exported=link.name;
        provider=load(via.file) ?? "";
      }
      if (item.def.kind==="fn" && (!provider || !hasExport(provider,item.def,load)))
        throw new BindingConflict(error);
      return provider;
    }
    function checkForwardedFunction(item:Resolved,code?:string) {
      if (item.def.kind!=="fn" || item.vis!=="pub" || item.via===item.def.owner || item.via.inline.length ||
          item.via.crate.sourceRoot!==root || item.def.owner.crate.sourceRoot!==root) return;
      const ts=code ?? load(item.via.file);
      if (ts) verifiedProvider(item,ts,item.name);
    }
    function scopeAt(nested:string[]) {
      let scope=dynamic?.owner ?? locate(resolve(file));
      for (const name of nested) {
        const next=child(scope,name);
        if (!next) throw new SyntaxError("無法解析行內模組 " + name);
        scope=next;
      }
      return scope;
    }
    // Rebuild the interface in its defining scope. All generated declarations
    // belong to the consumer, including transitive package and sysroot imports.
    function dynamicType(def:SymbolDef) {
      const owner=def.owner,bounds=def.dynamicBounds!,base=owner.names.get(bounds[0]);
      const header=base?.traitHeader;
      if (dynamic || !base || !header || header.parent || base.kind!=="trait" || base.vis!=="pub" ||
          base.lifetimes || base.parameters?.length!==0 || base.generated || base.expansion || base.inferred ||
          owner.inline.length || owner.crate.sourceRoot!==root || def.generated || def.expansion || def.inferred ||
          !/^\w+(?: \+ \w+(?: :: \w+)*)*$/.test(bounds.join(" ")) ||
          header.body.some(t=>["{","}","!","Self"].includes(t)))
        throw new SyntaxError("無法投影動態 trait "+def.name);
      const imports=owner.uses.filter(u=>!u.glob && !u.vis && (bounds.includes(u.local) || header.body.includes(u.local)));
      const source=[
        ...imports.map(u=>{
          const alias=u.path.at(-1)===u.local ? "" : " as "+u.local;
          return "use "+u.path.join("::")+(u.selfImport ? "::{self"+alias+"}" : alias)+";";
        }),
        "pub trait "+base.name+" { "+header.body.join(" ")+" }",
        "pub type "+def.name+" = dyn "+bounds.join(" ")+";",
      ].join("\n");
      const dest=target(owner.file),id=rustPath(owner,def.name);
      const path=join(dirname(dest),"@"+basename(dest,".ts")+"."+def.name,basename(dest));
      const project=createResolver(file,path,load,true,typePaths,externalTypes,undefined,def);
      const ts=translateItems(source,compatSpecifier,project);
      checkSimilarity(id,source,ts);
      return typePaths.request(resolve(file),id,path.replace(/\.ts$/,".d.ts"),()=>ts);
    }
    const localDeclarations=new WeakMap<Use,SymbolDef>();
    const resolveItems: ResolveUse = (directives, after, nested = [], block, hoisted = []) => {
      const {uses, modules} = directives;
      if (!directives.symbols && !directives.enumSymbols && !modules.length && uses.length && uses.every(u => bootstrap.has(u.path.join("::")))) {
        // The upstream span module still needs macros that cannot be translated.
        const dir = owner(resolve(file))?.dependencies.get(uses[0].path[0]);
        const entry = dir && owners.get(dir)?.entry;
        if (!entry || !load(entry)) return bootstrapUse(directives, after);
      }
      const scope=scopeAt(nested);
      const pendingAliases=new Map<string,{dep:Scope;via?:string}>();
      const declarations: string[] = [];
      const names = new Set(block ? [] : [...scope.names.keys(), ...modules.map(m => m.name)]);
      const explicit = new Set(uses.filter(u => !u.glob).map(u => u.local));
      const globs = new Map<string, {item: Resolved; vis: Visibility}>();
      const emittedTables=new Set<string>();
      const globSources=new Map<Resolved,Scope>();
      const hiddenGlobNames=new Set<string>();
      const ambiguous = new Set<string>();
      const groups = new Map<string,string[]>();
      const blockConstants=new Map<string,{index:number;fields:string[]}>();
      const stringBindings=new Map<string,string>();
      const defaultImports=new Map<string,string>();
      const erasedGroups=new Map<string,string[]>();
      const displayDerives=new Map<string,string[]>();
      const typeExports=new Map<string,string[]>();
      const forwarded = new Map<string,string[]>();
      const directExports = new Set<Resolved>();
      const payloadExports=new Map<string,string[]>();
      const traitRoutes=new Map<Resolved,string>();
      const exports: string[] = [];
      // Importing Color::Red does not put Color into Rust's local scope.
      // Its TS backing binding must not shadow another enum or user name.
      const enumBindings=new Map<string,string>();
      const variantModules=new Map<SymbolDef,string>();
      const occupied=new Set([...names,...explicit].map(tsName));
      function enumBinding(spec:string,name:string) {
        const key=spec+"::"+name;
        const old=enumBindings.get(key);
        if (old) return old;
        let alias=tsName(name);
        if (occupied.has(alias) || globs.has(name)) alias="$enum"+enumBindings.size;
        occupied.add(alias);
        enumBindings.set(key,alias);
        return alias;
      }
      // Only combine siblings exported from the same module. Two distinct
      // routes to a declaration can have different public names.
      const siblings=new Map<Scope,Set<string>>();
      const providers=new Map<SymbolDef,string>();
      // Keep the public binding separate from its definition. A single
      // enum can be reexported under two names in the same use group.
      const groupedEnums=new Map<Resolved,{spec:string;name:string}>();
      function namespaceFile(via:Scope,internal=false) {
        return target(via.file).replace(/\.ts$/,via.inline.map(id=>"."+id).join("")+(internal ? ".crate.enums.ts" : ".enums.ts"));
      }
      function requestNamespace(spec:string,view?:{via:Scope;local:string;variant?:string;types?:string;methods?:string[];indexName?:string;extra?:ForwardMember[];internal?:boolean;variantType?:boolean}) {
        const requests=namespaceRequests.get(resolve(file)) ?? new Set<EnumNamespace>();
        if (view) {
          const internal=view.internal || view.types?.startsWith("crate-types/");
          const path=namespaceFile(view.via,internal);
          const key=(internal ? "crate/" : "")+rustPath(view.via).replaceAll("::","/");
          requests.add({spec,key,local:view.local,variantType:view.variantType,variant:view.variant,types:view.types,indexName:view.indexName,methods:view.methods,extra:view.extra,
            target:"./"+relative(out,path).split(sep).join("/")});
        } else requests.add(spec);
        namespaceRequests.set(resolve(file),requests);
      }
      const forwardedCalls=new Set<string>();
      function verifyMethods(def:SymbolDef,name:string,calls:Set<string>) {
        if (!matchedEnums.has(def)) throw new SyntaxError("無法匯入列舉方法 "+name);
        const methods=def.owner.enumMatches?.get(def.name);
        for (const id of calls)
          if (!methods?.some(m=>m.id===id)) throw new SyntaxError("未知的列舉方法 "+name+"::"+id);
      }
      function enumProvider(item:Resolved,options:{
        qualified?:boolean; callPath?:string; runtime?:boolean; publicPath?:string; view?:{via:Scope;local:string;variant?:string;types?:string;variantType?:boolean}
      }):string|undefined {
        const {qualified,runtime,publicPath,view}=options;
        const {def,via}=item;
        const body=def.expandedEnum ?? ((qualified || runtime) && projectable(def) ? def.enumBody : undefined);
        const shape=(qualified || runtime) && genericShape(def);
        if (!aliases || !managed || (!body && !shape) || via!==def.owner || via===scope ||
            via.crate.sourceRoot!==root || (via.inline.length && !qualified) || item.route || def.inferred ||
            def.generated || def.expansion || def.external || load(via.file)!==undefined) return;
        const key=publicPath ?? rustPath(via,def.name);
        const spec=provideEnum(def,key,body,shape || undefined);
        if (!qualified) providers.set(def,JSON.stringify(spec));
        const path=options.callPath,calls=path && directives.enumCalls?.get(path);
        if (qualified && path && calls) {
          if (qualifiedUnits.get(path)!==def) throw new SyntaxError("列舉方法來源衝突 "+path);
          verifyMethods(def,path,calls);
          requestNamespace(spec,{...(view ?? {via,local:def.name}),methods:[...calls]});
          forwardedCalls.add(path);
        } else if (qualified) requestNamespace(spec,view ?? (indexEnum(def) || shape ? {via,local:def.name} : undefined));
        return spec;
      }
      function specifier(dep: Scope, item: Resolved,record=true): string {
        const grouped=groupedEnums.get(item);
        if (grouped) return grouped.spec;
        if (dep===item.def.owner && providers.has(item.def)) return providers.get(item.def)!;
        if (dep.crate.sourceRoot!==root) {
          const requested=constants.get(dep);
          if (requested && (item.def.module || (item.def.integer && requested.has(item.name)))) {
            const pkg=packageRoots.get(dep.crate.sourceRoot)!;
            const path=rustPath(dep).split("::").slice(1);
            if (!/^[\w.+-]+$/.test(pkg) || !path.every(part=>/^[A-Za-z_]\w*$/.test(part)))
              throw new SyntaxError("不支援的套件常數路徑 "+pkg);
            const types=item.def.module && [...packageModules.values()].find(view=>view.source===dep)?.spec;
            const {body,hash}=constantModule(requested,types);
            const key=[pkg,...path,"@"+hash].join("::");
            const output=join(out,"@deps",pkg,...path,"constants."+hash+".ts");
            // An implicit nested path already spells the module at each use.
            // Include the package version in the 64-bit digest, not just the body.
            const alias=qualifiedConstants.has(dep)
              ? [dep.crate.name,...path].join("/")+"@"+Bun.CryptoHasher.hash("sha256",key).subarray(0,8).toString("base64url")
              : undefined;
            return JSON.stringify(dependencyPaths.request(resolve(file),key,output,()=>body,alias));
          }
          const spec=externalEnum(item,record);
          if (!spec) throw new SyntaxError("需要來源樹外的實作 "+item.name);
          return JSON.stringify(spec);
        }
        const dependency = target(dep.file);
        if (aliases && managed && dep.crate !== scope.crate) {
          // Use the exported binding before local "as" renaming. Re-exports
          // point to the module providing that binding, including its alias.
          const name = item.def.module ? undefined : item.name.split(".")[0];
          const grouped=item.def.unitStruct || (siblings.get(dep)?.size ?? 0)>1;
          const spec = traitRoutes.get(item) ?? item.route ?? rustPath(dep,grouped ? undefined : name);
          if (record) register(resolve(file),spec,dep.file);
          return JSON.stringify(spec);
        }
        return JSON.stringify(modulePath(dest, dependency));
      }
      function validateDeclaration(def:SymbolDef,local:string,arities:Set<number>,method?:string) {
        const parameters=def.parameters;
        const lifetimes=directives.lifetimeUses?.get(local);
        if (!parameters || arities.size!==1 || !arities.has(parameters.length) ||
            (lifetimes ? lifetimes.size!==1 || !lifetimes.has(def.lifetimes ?? 0) : !!def.lifetimes)) {
          throw new BindingConflict("無法確認型別參數 "+local);
        }
        const fields=publicFields(def);
        for (const field of directives.fieldReads?.get(local) ?? []) {
          if (field!==method && !fields.has(field)) throw new SyntaxError("無法確認公開欄位 "+local+"."+field);
        }
      }
      function emit(item: Resolved, rustName: string, vis: Visibility, sourceUse?:Use) {
        for (const field of directives.fieldReads?.get(rustName) ?? []) {
          const access=item.def.fieldVisibility?.get(field);
          if(access!==undefined&&!visible({via:item.def.owner,vis:access},scope))
            throw new SyntaxError("無法存取私有欄位 "+rustName+"."+field);
        }
        const local = item.def.module && !block && !vis ? moduleName(scope,rustName) : tsName(rustName);
        const atomic=atomicBinding(item);
        if (atomic) {
          if (local==="_") return;
          if (atomic==="AtomicU64") for (const method of directives.fieldReads?.get(rustName) ?? []) {
            if (!["load","store","fetch_add","fetch_max","fetch_min"].includes(method))
              throw new SyntaxError("尚未實作 AtomicU64."+method);
          }
          // Keep an inline module's public forwarding path. It is initialized
          // after the child namespace and supplies both type and value.
          if (!block && item.via.parent===scope && item.via.file===scope.file &&
              modules.some(m=>m.body && m.name===moduleRef(item.via).name)) {
            after.push((vis ? "export " : "")+"import "+local+" = "+tsName(moduleRef(item.via).name)+"."+tsName(item.name)+";");
            return;
          }
          if (block || nested.length || atomic.startsWith("Ordering.")) {
            const path=aliases && managed ? compatSpecifier : modulePath(dest,join(import.meta.dir,"compat"));
            const line='import * as $atomic from '+JSON.stringify(path)+';';
            if (!hoisted.includes(line)) hoisted.push(line);
            if (atomic.startsWith("Ordering."))
              (block ?? declarations).push((vis ? "export " : "")+"const "+local+" = $atomic."+atomic+";");
            else if (block) block.push("const "+local+" = $atomic."+atomic+";","type "+local+" = $atomic."+atomic+";");
            else declarations.push((vis ? "export " : "")+"import "+local+" = $atomic."+atomic+";");
          } else {
            if (!directives.compat) throw new SyntaxError("需要相容層 "+rustName);
            directives.compat.add(atomic+(atomic===local ? "" : " as "+local));
            if (vis) exports.push(local);
          }
          return;
        }
        const path=compatPath(item.def);
        if (path) {
          const binding=compatBindings.get(path);
          if (!binding || vis || block || nested.length || !directives.compat) throw new SyntaxError("需要外部模組 "+path);
          if (local!=="_") directives.compat.add(binding+(binding.replace(/^type /,"")===local ? "" : " as "+local));
          return;
        }
        if (item.def.expansion) throw new SyntaxError("巨集已展開，仍需翻譯 Rust 實作 " + item.def.expansion.origin);
        if (item.def.generated) throw new SyntaxError("需要生成檔的 TS 實作 " + item.def.generated);
        if (item.def.foreign) throw new SyntaxError("需要外部 ABI 繫結 " + item.name);
        if (item.def.inferred) throw new SyntaxError((item.def.inferred.startsWith("build.rs") ? "需要建置產物 " : "需要程序巨集展開 ") + item.def.inferred);
        if (item.def.kind === "macro") throw new SyntaxError("需要巨集展開 " + item.name);
        const variants=variantModules.get(item.def);
        if (variants && !vis && local!=="_") {
          const name=item.variant ?? item.def.name;
          const group=groups.get(variants) ?? [];
          const binding=name+(name===local ? "" : " as "+local);
          const index=item.variant ? group.findIndex(s=>s.split(" ")[0]===item.def.name) : -1;
          if (index>=0) group.splice(index,0,binding);
          else group.push(binding);
          groups.set(variants,group);
          return;
        }
        const constructor=item.def.kind==="struct" && (item.def.hasConstructor || item.def.unitStruct);
        const enumAlias=item.def.kind==="enum" && !item.variant;
        const payload=enumAlias && item.def.layout==="payload" && (vis || directives.payloadTypes?.has(rustName));
        if (payload && (occupied.has(local+"Value") || globs.has(rustName+"Value"))) {
          throw new SyntaxError("列舉資料型別名稱衝突 "+local+"Value");
        }
        const directAlias=item.def.aliasHeader && item.def.parameters?.length && item.via===item.def.owner;
        if (!vis && (directAlias || (payload && item.def.lifetimes))) {
          const arities=directives.typeUses?.get(rustName);
          if (arities) validateDeclaration(item.def,rustName,arities);
        }
        const dep = item.def.module ?? item.via;
        const typeModule=packageModules.get(rustName);
        if (typeModule && !block && !nested.length) {
          if (vis || typeModule.source!==item.def.module)
            throw new SyntaxError("套件型別命名空間衝突 "+rustName);
          if (!directives.valueUses?.has(rustName)) {
            declarations.push("import type * as "+local+" from "+JSON.stringify(typeModule.spec)+";");
            return;
          }
          // One TS namespace can carry both erased types and verified
          // numeric constants. Preserve the Rust spelling for both.
          if (!constants.has(dep)) throw new SyntaxError("套件型別命名空間衝突 "+rustName);
        }
        const fromConstants=aliases && managed && constants.has(dep) &&
          (item.def.module ? !vis && !block && !nested.length : item.def.owner===dep && !!item.def.integer);
        const fromPackage=dep.crate.sourceRoot!==root;
        if ((fromPackage || item.def.owner.crate.sourceRoot!==root) && !fromConstants && !externalEnum(item,false))
          throw new SyntaxError("需要來源樹外的實作 " + item.name);
        // A dependency can reexport its enum under a different spelling.
        // The generated module exports the defining name, never the alias.
        const exportName=fromPackage ? item.def.name+(item.variant ? "."+item.variant : "") :
          groupedEnums.get(item)?.name ?? item.name;
        if (aliases && managed && vis === "pub" && !nested.length && !block && rustName !== "_" && publicScope(scope)) {
          const spec=rustPath(scope,rustName);
          if (!item.def.module) register(scope.file,spec,scope.file);
          else if (!dep.inline.length && spec!==rustPath(dep)) {
            pendingAliases.set(spec,{dep,via:item.route});
          }
        }
        if (block && local!=="_" && !vis && enumAlias && standardCrate(dep.crate) && item.def.unitOnly) {
          const outer=directives.enclosingImports?.find(u=>u.local===rustName);
          const prior=outer && imported(scope,outer);
          if (prior && !prior.variant && prior.def===item.def) return;
          if (directives.isolatedNames?.has(local)) {
            const binding=exportName+(exportName===local ? "" : " as "+local);
            hoisted.push("import { "+binding+" } from "+specifier(dep,item)+";");
            return;
          }
        }
        if (block || nested.length || (!fromPackage && dep.inline.length)) {
          if (local === "_") return;
          const blockConstant=block && !vis && !fromPackage && dep===item.def.owner && !dep.inline.length &&
            item.def.kind==="const" && !item.variant && !providers.has(item.def);
          let base = "";
          if (dep.file !== scope.file) {
            if (!fromPackage && !providers.has(item.def)) {
              const ts=load(dep.file);
              if (ts===undefined) throw new SyntaxError("依賴未翻譯 " + relative(root, dep.file));
              if (blockConstant && !hasRuntimeExport(ts,exportName)) throw new SyntaxError("常數尚未匯出 "+exportName);
            }
            const spec = specifier(dep,item);
            // A block's path may start with a file-level module alias. Check
            // the resolved module and emitted path before reusing that alias.
            if (blockConstant && sourceUse && dep.crate===scope.crate && directives.enclosingModules?.size) {
              const outer=directives.enclosingModules.get(sourceUse.path[0]);
              const prior=outer && imported(scope,outer);
              if (outer && prior?.def.module===dep && moduleName(scope,outer.local)===outer.local &&
                  specifier(dep,prior,false)===spec) {
                base=outer.local;
                wholeModules.add(base);
              }
            }
            if (!base) {
              if (!namespaceImports.has(spec)) {
                // A crate-relative signature can already require this module.
                // Its synthetic name cannot collide with Rust identifiers.
                const shared=block && !nested.length && item.def.module===dep && !dep.inline.length
                  ? anchoredModules.get(dep) : undefined;
                const alias = shared ?? "$use" + namespaceImports.size;
                namespaceImports.set(spec,alias);
                hoisted.push("import * as " + alias + " from " + spec + ";");
              }
              base = namespaceImports.get(spec)!;
              if (blockConstant) {
                const views=blockNamespaces.get(uses) ?? new Map<Scope,string>();
                views.set(dep,base);
                blockNamespaces.set(uses,views);
              }
            }
          }
          // Share the module import, but destructure constants in this
          // lexical block only. A sibling can rename the same keys freely.
          if (blockConstant && base) {
            const group=blockConstants.get(base) ?? {index:block.length,fields:[]};
            group.fields.push(exportName+(exportName===local ? "" : ": "+local));
            blockConstants.set(base,group);
            if (group.fields.length===1) block.push("const "+local+" = "+base+"."+exportName+";");
            return;
          }
          const source = [base,...(fromPackage ? [] : dep.inline.map(tsName)),item.def.module ? "" : exportName].filter(Boolean).join(".");
          if (!source) throw new SyntaxError("無法綁定根模組命名空間");
          if (source === local && !vis) return;
          const output = block ?? (dep.file === scope.file ? after : declarations);
          const prefix = vis ? "export " : "";
          if (payload) output.push(prefix+"type "+local+"Value = "+source+"Value;");
          if (!constructor && ["type","struct"].includes(item.def.kind)) {
            output.push(prefix + "type " + local + " = " + source + ";");
          } else if (!block && (item.def.module || source.includes(".")) && !item.name.includes(".")) {
            output.push(prefix + "import " + local + " = " + source + ";");
          } else {
            output.push(prefix + "const " + local + " = " + source + ";");
            if (constructor || (block && enumAlias)) {
              output.push("type " + local + " = " + source + ";");
            }
          }
          return;
        }
        if (dep === scope) {
          if (local === "_") return;
          if (item.def.module) throw new SyntaxError("尚未支援同模組命名空間匯入 " + local);
          const prefix=vis ? "export " : "";
          if (enumAlias || constructor) {
            const original=item.def.owner===scope ? item.def.name : item.name;
            // Initialize aliases after their backing value, including forward uses.
            const output=item.def.owner===scope ? directives.afterDefinition?.get(original) ?? after : after;
            if (payload) output.push(prefix+"type "+local+"Value = "+original+"Value;");
            if (constructor || item.def.layout==="mixed") {
              output.push(prefix+"type "+local+" = "+original+";",prefix+"const "+local+" = "+original+";");
            } else output.push(prefix+"import "+local+" = "+original+";");
            return;
          }
          const typeOnly = ["struct", "type"].includes(item.def.kind);
          after.push((vis ? "export " : "") + (typeOnly ? "type " : "const ") + local + " = " + item.name + ";");
          return;
        }
        const ts = fromPackage || providers.has(item.def) ? "" : load(dep.file);
        const literal=item.def.stringSource;
        if (literal && ts && item.via===item.def.owner && !hasExport(ts,item.def))
          throw new SyntaxError("缺少字串值匯出 "+item.name);
        if (literal && ts===undefined && aliases && managed && !block && !nested.length &&
            !item.variant && local!=="_" && item.def.owner.file!==scope.file && validString(item.def)) {
          if (item.def.vis==="crate" && item.def.owner.crate!==scope.crate)
            throw new SyntaxError("項目不可見 "+item.name);
          const def=item.def,spec=stringProvider(def);
          if (!vis && stringModules.size) {
            const member=def.name+(def.name===local ? "" : " as "+local);
            stringBindings.set(local,"export { "+member+" } from "+JSON.stringify(spec)+";");
            return;
          }
          const direct=directExports.has(item),table=direct ? forwarded : groups;
          const key=JSON.stringify(spec),entries=table.get(key) ?? [];
          entries.push(def.name+(local===def.name ? "" : " as "+local));
          table.set(key,entries);
          if (vis && !direct) exports.push(local);
          return;
        }
        if (ts === undefined) throw new SyntaxError("依賴未翻譯 " + relative(root, dep.file));
        if (local === "_") return;
        if (item.def.choice && ts) {
          if (item.via===item.def.owner && !hasExport(ts,item.def))
            throw new SyntaxError("未匯出泛型列舉 "+item.def.name);
          const arities=directives.signatureArities?.get(rustName);
          if (arities) validateDeclaration(item.def,rustName,arities,item.def.choice.method);
        }
        const projection=projectedTypes(ts);
        if (projection && !item.def.module) {
          const origin=projection.relative ? rustPath(dep,projection.origin) : projection.origin;
          const runtime=projection.mixed && projectableUnit(item.def);
          if ((!runtime && !projectableType(item.def)) || origin!==rustPath(item.def.owner) ||
              projection.names.get(exportName)!==item.def.name)
            throw new BindingConflict("型別轉送與來源不符 "+exportName);
          if (!vis && !runtime) {
            const arities=directives.typeUses?.get(rustName);
            if (!arities) throw new SyntaxError("轉送項目只有型別 "+rustName);
            validateDeclaration(item.def,rustName,arities);
            if (!projection.mixed && aliases && managed && dep.crate!==scope.crate && !item.route && publicScope(dep) &&
                (siblings.get(dep)?.size ?? 0)>1) {
              const path=rustPath(dep).replaceAll("::","/");
              register(resolve(file),path,dep.file);
              const group=erasedGroups.get(path) ?? [];
              group.push(exportName+(exportName===local ? "" : " as "+local));
              erasedGroups.set(path,group);
              return;
            }
          }
        }
        const spec = specifier(dep,item);
        if (item.def.module) {
          const unused = !scope.qualified.has(rustName);
          if (vis && unused) declarations.push("export * as " + local + " from " + spec + ";");
          else {
            if (namespaceImports.get(spec)!==local)
              declarations.push("import * as " + local + " from " + spec + ";");
            if (vis) exports.push(local);
          }
          return;
        }
        const [name, variant] = exportName.split(".");
        const value = new RegExp("^export ((?:abstract )?class|enum|const|function) " + name + "\\b", "m").test(ts) ||
          (item.def.kind==="struct" && hasRuntimeExport(ts,name));
        checkForwardedFunction(item,ts);
        if (ts && item.def.kind === "fn" && !value && item.via === item.def.owner) {
          throw new SyntaxError("函式尚未匯出 " + name);
        }
        if (directives.methodImpl?.name===rustName) {
          // TS allows callbacks with fewer parameters. Check the exact
          // argument counts from our generated interface before erasure.
          const provider=verifiedProvider(item,ts,rustName);
          const body=new RegExp("^export interface "+item.def.name+"(?:<[^\\n]+>)? \\{([\\s\\S]*?)^\\}$","m").exec(provider)?.[1];
          if (!body) throw new SyntaxError("未翻譯的 trait "+rustName);
          const methods=new Map(directives.methodImpl.methods);
          for (const line of body.split("\n").slice(1)) {
            if (!line.trim() || line.trimStart().startsWith("//")) continue;
            const signature=/^    (\w+)\(this: this(.*)\): void;$/.exec(line);
            if (!signature || methods.get(signature[1])!==(signature[2].match(/, \w+: /g)?.length ?? 0))
              throw new SyntaxError("實作與 trait 方法不符 "+rustName);
            methods.delete(signature[1]);
          }
          if (methods.size) throw new SyntaxError("未知的 trait 方法 "+rustName);
        }
        // Once the facade itself is translated, preserve the erasure
        // markers across named reexports and verified export-star modules.
        const forwardedType=item.def.kind==="trait" && item.via!==item.def.owner &&
          (starExport(item.via,ts,item.def,load) || ts.split("\n").some(line=>{
            const match=/^export (type )?\{ (.+) \}(?: from "[^"]+")?;$/.exec(line);
            return match && match[2].split(", ").some(entry=>
              (match[1] || entry.startsWith("type ")) && entry.split(" ").at(-1)===name);
          }));
        const trait=item.def.kind==="trait" && (forwardedType || hasExport(ts,item.def,load));
        if ((item.def.traitAlias || item.def.plainBounds || item.def.compositeAlias) && item.via===item.def.owner && !trait)
          throw new SyntaxError("未翻譯的 trait 別名 "+rustName);
        if (item.def.kind==="trait" && item.via===item.def.owner && !trait &&
            (directExports.has(item) || (item.def.boundedTrait && new RegExp("^export type "+name+"\\b","m").test(ts))))
          throw new SyntaxError("未匯出 trait "+rustName);
        if (trait) {
          if (directives.valueUses?.has(rustName)) throw new SyntaxError("trait 只能用於型別 "+rustName);
          const arities=directives.typeUses?.get(rustName);
          if (arities) validateDeclaration(item.def,rustName,arities);
        }
        const typeOnly = !value && !constructor && (trait || item.def.kind === "type" || item.def.kind === "struct");
        const impl=directives.methodImpl;
        if (typeOnly && impl?.inline.has(rustName) && !vis && !variant && !payload) {
          let path=spec;
          if (trait && aliases && managed && dep.crate!==scope.crate &&
              (item.route || (dep!==item.def.owner && spec===JSON.stringify(rustPath(dep,name))))) {
            // Only forward the verified member, never the whole private provider.
            const source:string=JSON.parse(spec);
            const module="traits/"+source.split("::").slice(0,-1).join("/");
            externalTypes.request(resolve(file),{module,pkg:"compiler",source,name,local:name});
            path=JSON.stringify(module);
          }
          impl.inline.set(rustName,"import("+path+")."+name);
          return;
        }
        const alias = variant ? enumBinding(spec,name) : local;
        // A private type-only use can keep the original local spelling.
        // The discriminant object remains available to value imports.
        if(directives.receiverTypes?.has(rustName)){
          if(ts&&item.def.enumMethods&&item.via===item.def.owner&&!hasExport(ts,item.def))
            throw new BindingConflict("無法確認列舉接收者型別 "+rustName);
          if(!enumAlias||!item.def.enumMethods||vis||payload||!directives.typeUses?.has(rustName)||
             directives.valueUses?.has(rustName)||!ts||item.via!==item.def.owner||!hasExport(ts,item.def))
            throw SyntaxError("無法確認列舉接收者型別 "+rustName);
          for(const method of directives.fieldReads?.get(rustName)??[]){
            const fn=inherentFunction(scope,item,method,true);
            if(fn?.arity!==1||fn.def.owner!==item.def.owner)
              throw SyntaxError("無法確認列舉方法 "+rustName+"::"+method);
          }
          const group=groups.get(spec)??[];
          group.push("type "+name+"Value as "+local);
          groups.set(spec,group);
          (directives.compositeImports??=new Set()).add(spec);
          return;
        }
        const binding = (typeOnly ? "type " : "") + name + (alias === name ? "" : " as " + alias);
        const direct=directExports.has(item);
        if (typeOnly && item.def.compositeAlias && !direct)
          (directives.compositeImports ??= new Set()).add(spec);
        const table=direct ? forwarded : groups;
        const group = table.get(spec) ?? [];
        if (!group.includes(binding)) group.push(binding);
        if (payload) {
          const member=name+"Value"+(name===local ? "" : " as "+local+"Value");
          if (direct && directives.onlyBoundAliases && aliases && managed) {
            if (item.via!==item.def.owner || !hasExport(ts,item.def))
              throw new SyntaxError("未匯出列舉資料型別 "+name+"Value");
            const entries=payloadExports.get(spec) ?? [];
            entries.push(member);
            payloadExports.set(spec,entries);
          } else group.push("type "+member);
          if (vis && !direct) exports.push("type "+local+"Value");
        }
        table.set(spec, group);
        if (variant) declarations.push("const " + local + " = " + alias + "." + variant + ";");
        if (vis && !direct) exports.push((typeOnly ? "type " : "") + local);
      }
      for (const mod of modules) {
        if (mod.body) continue;
        const sub = child(scope, mod.name)!;
        if (mod.vis || scope.qualified.has(mod.name)) {
          emit(moduleRef(sub), mod.name, mod.vis);
        } else if (directives.onlyUses && !uses.length && !nested.length && !block) {
          // A file made entirely of private module declarations still
          // depends on each child. Link it without making any names public.
          if (load(sub.file)===undefined)
            throw new SyntaxError("依賴未翻譯 " + relative(root, sub.file));
          declarations.push(...mod.comments ?? [],"import "+specifier(sub,moduleRef(sub))+";");
        }
      }
      let star:Scope|undefined;
      const dependencyNamespaces=new Map<Use,string>();
      function availableProvider(item:Resolved,groupedType=false):Resolved {
        if (aliases && managed && item.vis==="crate" && !item.variant && !item.route && item.via!==scope) {
          const provider=tableProvider(scope,item.def);
          if (provider && (provider===item.via || load(item.via.file)===undefined))
            return {...item,via:provider,name:item.def.name};
        }
        if (item.route || item.via===scope || !directProvider(item) || load(item.via.file)!==undefined) return item;
        const ts=load(item.def.owner.file);
        // A type-only group keeps the public Rust path even when a
        // constructor in a private child becomes available first.
        if(groupedType&&ts&&verifiedTupleExports(item.def,ts))return item;
        if (!ts || !hasExport(ts,item.def,load)) {
          // A loaded generic payload must keep its concrete fields. An
          // opaque fallback would give the same public path a second type.
          if (ts && item.def.choice) throw new SyntaxError("未匯出泛型列舉 "+item.name);
          if (ts!==undefined && item.def.layout==="payload" && item.def.lifetimes)
            throw new SyntaxError("未匯出列舉資料型別 "+item.name+"Value");
          return item;
        }
        const route=rustPath(item.via,item.name);
        forwardedBy.set(route,item.via.file);
        return {...item,via:item.def.owner,route};
      }
      // A private super import may form a cycle with the parent's pub use.
      // Resolve the Rust alias in its own scope but register all projected
      // declarations against the consumer, which can finish independently.
      const parentTypes=new Map<Use,string>();
      const parent=scope.parent;
      if (managed && aliases && !block && !nested.length && parent && !parent.inline.length &&
          parent.file!==scope.file && parent.crate.sourceRoot===root) {
        const candidates=uses.filter(u=>!u.vis && !u.glob && !u.extern && u.local!=="_" &&
          u.path.length===2 && u.path[0]==="super" && !directives.valueUses?.has(u.local));
        for (const u of candidates) {
          const def:SymbolDef|undefined=parent.names.get(u.path[1]);
          const alias=def?.compositeAlias;
          if (!def || !alias || def.owner!==parent || def.vis!=="pub" || load(parent.file,"type-only")!==undefined) continue;
          const project=createResolver(file,target(parent.file),load,true,typePaths,externalTypes,parent);
          const view=project.compositeAlias!(def.name,alias.region,alias.body,parent.uses);
          for (const entry of candidates) {
            if (entry!==u && (u.group===undefined || entry.group!==u.group)) continue;
            const item=imported(scope,entry);
            if (item?.via===parent && item.def.kind==="trait" && item.vis==="pub" && visible(item,scope) &&
                view.members.has(item.name)) parentTypes.set(entry,view.path);
          }
        }
      }
      // Discover function input and result enums before erasing any
      // type-only uses. Rust use declarations are independent of order.
      const importedItems=uses.map(u=>{
        let item=imported(scope,u,block ? [uses,...(directives.outer ?? [])] : []);
        if (!item) throw new SyntaxError("尚未解析匯入 " + u.path.join("::"));
        if (!u.glob && !u.vis && !u.selfImport && (u.enumNamespace ||
            (directives.valueUses?.has(u.local) && !directives.signatureArities?.has(u.local))))
          item=valueVariant(item,scope);
        const {def,via}=item;
        if (aliases && managed && !u.glob && !u.vis && def.dispatch && via===def.owner &&
            via!==scope && !nested.length && visible(item,scope)) {
          const spec=dispatchSpec(def);
          if (spec) providers.set(def,JSON.stringify(spec));
        }
        return item;
      });
      // A public glob may expose a translated group from a private child
      // before the parent can be emitted. Keep the public binding identity
      // and load only a checked projection of that child.
      const forwardedGroups=new Map<Use,Resolved>();
      if (managed && aliases && !nested.length && !block) {
        const candidates=new Map<number,number[]>();
        for (const [index,u] of uses.entries()) if (u.group!==undefined) {
          const group=candidates.get(u.group) ?? [];
          group.push(index);
          candidates.set(u.group,group);
        }
        for (const indexes of candidates.values()) {
          if (indexes.length<2) continue;
          const bindings=indexes.map(i=>importedItems[i]),group=indexes.map(i=>uses[i]);
          const parent=bindings[0].via;
          if (parent.crate===scope.crate || parent.crate.sourceRoot!==root || !publicScope(parent) ||
              !bindings.some(item=>projectableUnit(item.def)) || !bindings.some(item=>projectableType(item.def)) ||
              !group.every((u,i)=>!u.vis && !u.glob && !u.selfImport && !u.extern && u.local!=="_" &&
                !directives.enumCalls?.has(u.local) && !directives.enumDefaults?.has(u.local) &&
                bindings[i].via===parent && bindings[i].vis==="pub" && !bindings[i].route && !bindings[i].variant) ||
              load(parent.file) !== undefined) continue;
          for (const glob of parent.uses) {
            if (!glob.glob || glob.vis!=="pub") continue;
            const child=imported(parent,glob)?.def.module;
            const route=child && childGroup(parent,child);
            if (!child || !route || !bindings.every(item=>{
              const found=lookup(child,item.name,new Set());
              return found?.vis==="pub" && found.def===item.def && !found.variant;
            })) continue;
            const ts=load(child.file,"type-only"),projection=ts && projectedTypes(ts);
            if (!projection || !projection.mixed) continue;
            if (!bindings.every(item=>projection.names.get(item.name)===item.def.name &&
                (projection.relative ? rustPath(child,projection.origin) : projection.origin)===rustPath(item.def.owner)))
              throw new BindingConflict("群組轉送與來源不符 "+route);
            // A sibling shadowing any member makes the child namespace
            // unsuitable even when the consumer asks for only a subset.
            if (![...projection.names.keys()].every(name=>{
              const exposed=lookup(parent,name,new Set()),direct=lookup(child,name,new Set());
              return exposed?.vis==="pub" && direct?.vis==="pub" && sameBinding(exposed,direct);
            })) continue;
            forwardedBy.set(route,parent.file);
            group.forEach((u,i)=>forwardedGroups.set(u,{...bindings[i],via:child,route}));
            break;
          }
        }
      }
      const resolved=uses.map((u,index)=>{
        let item=importedItems[index];
        // A public alias changes the visible path, not the enum identity.
        // Only substitute after Rust resolution and both module loads failed.
        const original=item;
        const forwarded=forwardedGroups.get(u);
        if (forwarded) return {u,item:forwarded,original};
        const {def,via}=item;
        if (!u.vis && !u.glob && appliedValues.get(u.local)===def) return {u,item,original};
        // A synthesized full path was checked segment by segment in
        // qualified(). Keep its public spelling and bind the definition
        // separately, even when a reexport changed the enum's name.
        if (u.enumNamespace) {
          const standard=standardCrate(via.crate) && standardCrate(def.owner.crate);
          const pkg=standard ? "sysroot-"+via.crate.name : packageRoots.get(via.crate.sourceRoot);
          const types=directives.packageNamespaces?.get(u.local);
          if (pkg && (standard || via.crate===def.owner.crate) && def.unitOnly && !item.variant &&
              item.vis==="pub" && item.name===u.path.at(-1)) {
            // Use the public module for the namespace, and the definition
            // for the enum identity, even through a private submodule.
            const spec=externalEnum(reference(def),true);
            const route=rustPath(via).split("::").slice(1);
            if (!spec || route.some(id=>!/^[A-Za-z_]\w*$/.test(id)) ||
                (types && types!==packageModule(via,pkg)))
              throw new SyntaxError("無法載入套件列舉 "+u.path.join("::"));
            const key="enum:"+[pkg,...route].join("/");
            const target=[".","@deps",pkg,...route,"mod.enums.ts"].join("/");
            const requests=namespaceRequests.get(resolve(file)) ?? new Set<EnumNamespace>();
            requests.add({spec,key,target,local:item.name,types});
            namespaceRequests.set(resolve(file),requests);
            dependencyNamespaces.set(u,key);
            return {u,item,original};
          }
          if (types && types!=="types/"+rustPath(via).replaceAll("::","/"))
            throw new SyntaxError("套件型別命名空間衝突 "+u.local);
          const view=!types && !item.variant && via===def.owner && item.name===def.name
            ? undefined : {via,local:item.name,variant:item.variant,types};
          if (def.kind!=="enum" || item.name!==u.path.at(-1) ||
              !enumProvider(reference(def),{qualified:true,view,callPath:u.local+"."+item.name}))
            throw new SyntaxError("無法載入列舉命名空間 "+u.path.join("::"));
          return {u,item,original};
        }
        const tuples=tupleProviders.get(def);
        if (tuples && via===def.owner && !item.variant && !u.vis && !u.glob) {
          providers.set(def,JSON.stringify(tuples));
          return {u,item,original};
        }
        // A private use of a variant needs the runtime enum even when
        // only the public reexport is visible to the consumer.
        const runtime=!!(!u.vis && projectable(def) &&
          (dispatchTypes.has(def) || u.glob || item.variant || directives.valueUses?.has(u.local) ||
           (def.layout==="tuple" && directives.typeUses?.has(u.local)) ||
           (scope.qualified.has(u.local) && !(directives.methodImpl && directives.typeUses?.has(u.local)))));
        let publicPath:string|undefined;
        // A local pub use can forward a sysroot enum even when its module
        // consists of macro invocations we cannot emit as TypeScript yet.
        if (!u.vis && via.crate.sourceRoot===root &&
            standardCrate(def.owner.crate) && item.vis==="pub" && visible(item,scope) &&
            externalEnum(reference(def),false)) {
          item=item.variant ? {...reference(def),variant:item.variant,name:def.name+"."+item.variant} : reference(def);
        }
        if ((def.expandedEnum || runtime) && via!==def.owner && via!==scope && def.owner.file!==scope.file &&
            via.crate.sourceRoot===root && def.owner.crate.sourceRoot===root && !via.inline.length &&
            !def.owner.inline.length && !item.route &&
            ((item.vis==="pub" && def.vis==="pub") ||
             (runtime && via.crate===scope.crate && def.owner.crate===scope.crate &&
              visible(item,scope) && visible(reference(def),scope))) &&
            load(via.file)===undefined && load(def.owner.file)===undefined) {
          if (runtime && publicScope(via) && item.name.split(".")[0]===def.name)
            publicPath=rustPath(via,def.name);
          item={...item,via:def.owner,name:def.name+(item.variant ? "."+item.variant : "")};
        }
        if (u.local!=="_") enumProvider(item,{runtime,publicPath:u.group===undefined ? publicPath : undefined});
        // An associated-type projection reads the Rust definition directly.
        // Loading its reexporting parent here would create a false cycle.
        if (!u.glob && u.local!=="_" && !directives.associated?.has(u.local) && !parentTypes.has(u))
          item=availableProvider(item,u.group!==undefined&&!u.vis&&directives.typeUses?.has(u.local)&&
            !directives.valueUses?.has(u.local)&&!directives.fieldReads?.has(u.local));
        if (!u.glob && u.local!=="_" && !item.route && !item.def.module && !item.def.external) {
          if (item.def.integer && item.via===item.def.owner && packageRoots.has(item.via.crate.sourceRoot)) {
            const requested=constants.get(item.via) ?? new Map<string,IntegerLiteral>();
            requested.set(item.name,item.def.integer);
            constants.set(item.via,requested);
          }
          const names=siblings.get(item.via) ?? new Set<string>();
          names.add(item.name.split(".")[0]);
          siblings.set(item.via,names);
        }
        return {u,item,original};
      });
      // A pure tree of public modules re-exports individual names as
      // well as namespaces. No generated local binding uses these names.
      if (directives.publicFacade && !block && !nested.length && resolved.every(({u,item})=>
          u.vis==="pub" && !u.glob && !u.extern && u.local!=="_" && !item.variant &&
          item.via.parent===scope && item.via===item.def.owner && !item.def.module &&
          u.path.length===2 && modules.some(m=>m.name===u.path[0]))) {
        for (const {item} of resolved) directExports.add(item);
      }
      // A private mod declaration does not itself require a local TS
      // binding. Forward verified pub uses directly in a pure facade.
      if ((directives.onlyUses || directives.onlyBoundAliases) && modules.length && !block && !nested.length &&
          modules.every(m=>!m.vis && !m.body) && resolved.every(({u,item})=>
            u.vis==="pub" && !u.glob && !u.extern && u.local!=="_" && !item.variant &&
            item.via.parent===scope && item.def.owner===item.via && !item.def.module &&
            u.path[0]==="self" && u.path.length===3 && modules.some(m=>m.name===u.path[1]))) {
        for (const {item} of resolved) directExports.add(item);
      }
      // Pure trait facades have no local uses. Even when the public
      // module is unfinished, verified siblings in one TS module can
      // share a public path. Never expose the private module as a path.
      if (directives.onlyUses && !nested.length && !block && resolved.length) {
        const {item:first,original,u:head}=resolved[0];
        if (head.group!==undefined && first.via!==scope && resolved.every(({item,u,original:source})=>
            u.group===head.group && u.vis==="pub" && !u.glob && !u.extern && u.local!=="_" &&
            item.def.kind==="trait" && item.via===first.via && (!first.route || item.def.owner===first.via) &&
            source.via===original.via && !!item.route===!!first.route)) {
          const route=first.route && resolved.length>1 && childGroup(original.via,first.via);
          if (route) forwardedBy.set(route,original.via.file);
          for (const {item} of resolved) {
            directExports.add(item);
            if (route) traitRoutes.set(item,route);
          }
        }
      }
      // Named imports and reexports must share the original index identity.
      const indexBindings=new Map<SymbolDef,{spec:string;members:Set<string>}>();
      function bindIndex(def:SymbolDef,original:Resolved,u:Pick<Use,"vis"|"local">) {
        if (u.local==="_" || indexBindings.has(def) ||
            (def.kind==="struct" && !u.vis && !directives.valueUses?.has(u.local) &&
             !directives.indexMethods?.has(u.local))) return;
        const owner=def.owner;
        if (owner===scope) return;
        const key=indexSource(def);
        if (!key) return;
        const {record,index}=key;
        const route=record===def && !u.vis && original.vis==="pub" && original.name===record.name &&
          publicScope(original.via) && !original.route && original.via.crate.sourceRoot===root
          ? rustPath(original.via,record.name).replaceAll("::","/") : undefined;
        const {spec,members}=indexProvider(file,record,index,directives.onlyUses && u.vis==="pub" ? "group" : "named",route);
        for (const id of members) indexBindings.set(owner.names.get(id)!,{spec,members});
      }
      const allowIndexes=aliases && managed && !block && !nested.length;
      if (allowIndexes) for (const {item:{def},original,u} of resolved)
        if (!u.glob && !u.extern) bindIndex(def,original,u);
      // An unused or type-only self can share the verified sibling index
      // projection. A value use still needs the actual module.
      const projectedSelf=new Set<Use>();
      const indexGroups=new Map<Use,Resolved>();
      const groupedTypes=new Map<Use,ForwardMember>();
      if (allowIndexes && !modules.length) for (const {u,item} of resolved) {
        const via=item.def.module;
        const types=packageModules.get(u.local);
        const typed=via && types?.source===via && !directives.valueUses?.has(u.local) &&
          !wholeModules.has(u.local) && !enumModules.has(u.local) && tsName(u.local)===u.local &&
          !lookup(via,u.local,new Set())?.vis;
        if (!via || !u.selfImport || u.vis || (!directives.unusedSelf?.has(u) && !typed) || u.group===undefined || via===scope ||
            via.crate!==scope.crate || via.file===scope.file || load(via.file)!==undefined) continue;
        for (const sibling of resolved) {
          const member=sibling.u;
          if (member.group!==u.group || member.vis || member.glob || member.local==="_" ||
              sibling.original.via!==via || !indexBindings.has(sibling.item.def)) continue;
          if (typed) groupedTypes.set(member,{name:u.local,from:types.spec,typeOnly:true,namespace:true});
          projectedSelf.add(u);
          indexGroups.set(member,sibling.original);
        }
      }
      function emitIndex(def:SymbolDef,local:string,key:string,vis:Visibility,via?:Scope,member?:string,namespace?:ForwardMember) {
        const index=indexBindings.get(def);
        if (!index || local==="_") return false;
        const arities=directives.typeUses?.get(local);
        if (arities) validateDeclaration(def,local,arities);
        const table=vis ? forwarded : groups;
        const internal=namespace?.from.startsWith("crate-types/");
        const spec=JSON.stringify(!via ? index.spec : member ? modulePath(dest,namespaceFile(via,internal)) :
          rustPath(via).replaceAll("::","/"));
        const group=table.get(spec) ?? [];
        const extra:ForwardMember[]=[];
        if (namespace && !group.includes("type "+namespace.name)) {
          extra.push(namespace);
          group.push("type "+namespace.name);
        }
        if (via && member && directives.compat?.size===1) {
          // Keep the primitive spelling in the same import as the index.
          const scalar=[...directives.compat][0].match(/^type (u8|u16|u32|usize)$/)?.[1];
          if (scalar && !explicit.has(scalar) && !names.has(scalar) && !lookup(via,scalar,new Set())) {
            directives.compat.delete("type "+scalar);
            extra.push({name:scalar,from:compatSpecifier,typeOnly:true});
            group.push("type "+scalar);
          }
        }
        const name=via ? member ?? local : def.name;
        if (via) requestNamespace(index.spec,{via,local:name,indexName:def.name,internal,
          extra:extra.length ? extra : undefined});
        group.push(name+(name===key ? "" : " as "+tsName(key)));
        table.set(spec,group);
        return true;
      }
      // An export-star is safe only for an exact, unrenamed public group.
      const projection=indexBindings.get(resolved[0]?.item.def);
      if (projection && directives.onlyUses && projection.members.size===resolved.length &&
          new Set(resolved.map(({u})=>u.local)).size===resolved.length &&
          resolved.every(({item,u})=>u.vis==="pub" && !u.glob && u.local===item.def.name &&
            !names.has(u.local) && indexBindings.get(item.def)?.spec===projection.spec)) {
        for (const {item,u} of resolved) {
          rebind(scope,u.local,u.vis,item);
          if (publicScope(scope)) register(resolve(file),rustPath(scope,u.local),resolve(file));
        }
        return ["export * from "+JSON.stringify(projection.spec)+";"];
      }
      // Group enum imports by the public module through which they were found.
      if (!block && !nested.length) {
        const groups=new Map<number,Map<Scope,typeof resolved>>();
        for (const entry of resolved) {
          const {u,item,original}=entry;
          if (u.group===undefined || u.vis || u.glob || u.local==="_" || item.variant || directives.enumDefaults?.has(u.local) || directives.enumCalls?.has(u.local) ||
              item.def.kind!=="enum" || tupleProviders.has(item.def) || !providers.has(item.def) || item.via!==item.def.owner || item.def.owner.inline.length) continue;
          const scopes=groups.get(u.group) ?? new Map<Scope,typeof resolved>();
          const entries=scopes.get(original.via) ?? [];
          entries.push(entry);
          scopes.set(original.via,entries);
          groups.set(u.group,scopes);
        }
        for (const scopes of groups.values()) for (const [via,entries] of scopes) {
          if (entries.length<2) continue;
          const spec=JSON.stringify(rustPath(via).replaceAll("::","/"));
          for (const {item,original,u} of entries) {
            const name=original.name;
            const view=via===item.def.owner && name===item.def.name ? undefined : {via,local:name};
            if (directives.groupedVariants && item.def.layout==="tuple" && (scalarEnum(item.def) || typedMacro(item.def))) {
              const spec=providers.get(item.def)!;
              requestNamespace(JSON.parse(spec),{via,local:name,variantType:true});
              runtimeCompatUsers.add(resolve(file));
              directives.groupedVariants.add(u.local);
            } else enumProvider(item,{qualified:true,view});
            groupedEnums.set(item,{spec,name});
          }
        }
      }
      // A signature can use only part of a private group. Keep unused
      // enum tags and their sibling types on the same verified public path.
      const signatureGroups=new Map<Use,string>();
      // Preserve the complete type-only group when a record uses a subset
      // of its imports. The namespace and the named imports share a route.
      if (aliases && managed && !block && !nested.length && directives.valueUses) {
        for (const {u:self,item:origin} of resolved) {
          const via=origin.def.module,view=packageModules.get(self.local);
          if (!self.selfImport || self.vis || self.group===undefined || !via || via===scope ||
              via.crate!==scope.crate || view?.source!==via || !view.spec.startsWith("crate-types/") ||
              directives.valueUses.has(self.local)) continue;
          const siblings=resolved.filter(({u})=>u!==self && u.group===self.group);
          if (!siblings.every(({u,original})=>!u.vis && !u.glob && !u.extern && u.local!=="_" &&
              !original.variant && !original.route && original.via===via && original.vis==="crate" &&
              (original.def.vis==="crate" || original.def.vis==="pub") && original.def.owner.crate===scope.crate &&
              ["struct","type"].includes(original.def.kind) && !original.def.expansion &&
              !directives.valueUses!.has(u.local) && !directives.fieldReads?.has(u.local) &&
              !directives.payloadTypes?.has(u.local) && tsName(u.local)===u.local)) continue;
          for (const {u,item,original} of siblings) {
            const def=original.def,arities=directives.typeUses?.get(u.local);
            if (arities) validateDeclaration(def,u.local,arities);
            // A translated constant table already supplies a branded type.
            // A second opaque declaration would break assignability.
            if (item.via===def.owner && tableProvider(scope,def)===def.owner) {
              const source=rustPath(def.owner,def.name);
              register(resolve(file),source,def.owner.file);
              externalTypes.request(resolve(file),{module:view.spec,pkg:"compiler",source,name:def.name,local:original.name});
            } else if (compilerType(original,false,"crate-types")?.spec!==view.spec) continue;
            signatureGroups.set(u,view.spec);
          }
        }
      }
      if (aliases && managed && !block && !nested.length && directives.signatureOnly && directives.valueUses) {
        const candidates=new Map<number,typeof resolved>();
        for (const entry of resolved) {
          const id=entry.u.group;
          if (id===undefined) continue;
          const members=candidates.get(id) ?? [];
          members.push(entry);
          candidates.set(id,members);
        }
        for (const members of candidates.values()) {
          const via=members[0].original.via;
          if (via===scope || via.crate.sourceRoot!==root ||
              !members.some(({item})=>item.def.unitOnly) ||
              !members.some(({u})=>directives.traitTypes?.has(u.local) && directives.typeUses?.has(u.local)) ||
              !members.every(({u,item,original})=>!u.vis && !u.glob && !u.extern && !u.selfImport &&
                !original.variant && !original.route && original.via===via && original.vis==="pub" &&
                original.def.vis==="pub" && !original.def.expansion && original.def.owner.crate.sourceRoot===root &&
                !directives.valueUses!.has(u.local) && u.local!=="_" && tsName(u.local)===u.local &&
                (item.def.unitOnly ? projectable(item.def) && !directives.typeUses?.has(u.local) :
                  ["struct","type","enum"].includes(item.def.kind) && !providers.has(item.def) &&
                  !directives.payloadTypes?.has(u.local) && !directives.fieldReads?.has(u.local))) ||
              load(via.file)!==undefined || members.some(({item})=>load(item.def.owner.file)!==undefined)) continue;
          const key=rustPath(via).replaceAll("::","/");
          const types="types/"+key;
          for (const {u,item,original} of members) {
            const {def}=item;
            if (def.unitOnly) {
              if (!enumProvider(reference(def),{qualified:true,view:{via,local:original.name,types}}))
                throw new SyntaxError("無法確認群組列舉 "+u.local);
            } else {
              const arities=directives.typeUses?.get(u.local);
              if (arities) validateDeclaration(def,u.local,arities);
              if (compilerType(original,false)?.spec!==types)
                throw new SyntaxError("無法確認群組型別 "+u.local);
            }
            signatureGroups.set(u,key);
          }
        }
      }
      // Restrict export-star to an exact list of checked type declarations
      // and, for mixed groups, independently translated unit enums.
      if (aliases && managed && !nested.length && !block && directives.onlyUses && resolved.length>1) {
        const {item:first,u:head}=resolved[0];
        const provider=first.def.owner;
        const mixed=resolved.some(({item})=>projectableUnit(item.def));
        const sibling=provider.parent===scope && head.path[0]==="self" && head.path.length===3 &&
          modulePath(dest,target(provider.file))==="./"+head.path[1] && /^[A-Za-z_]\w*$/.test(head.path[1]);
        const local=sibling && resolved.every(({u,item})=>u.local===item.def.name && /^\w+$/.test(u.local)) &&
          (mixed || resolved.some(({item})=>item.def.kind==="type"))
          ? head.path[1]+".{"+resolved.map(({u})=>u.local).join(",")+"}" : undefined;
        const short=local && local.length<=200 ? local : undefined;
        const eligible=(!mixed || resolved.some(({item})=>projectableType(item.def))) &&
            head.group!==undefined && provider!==scope && provider.crate.sourceRoot===root &&
            !provider.inline.length && resolved.every(({u,item})=>
              u.vis==="pub" && u.group===head.group && !u.glob && !u.extern && !u.selfImport &&
              u.local!=="_" && tsName(u.local)===u.local && !item.variant && !item.route &&
              item.via===provider && item.def.owner===provider && item.vis==="pub" &&
              ((projectableType(item.def) && !asValue(item)) || projectableUnit(item.def)));
        const implementation=eligible ? load(provider.file) : undefined;
        const projections=implementation===undefined || mixed ? [] :
          resolved.map(({item})=>recordProjection(implementation,item.def));
        if (eligible && (implementation===undefined || (!mixed && projections.every(params=>params!==undefined)))) {
          const types=declaredTypes(provider);
          const locals=new Set<string>();
          const fields=resolved.map(({item,u})=>{
            if (!projectableUnit(item.def) && !types.has(item.def.name)) throw new SyntaxError("無法宣告型別 "+item.def.name);
            if (locals.has(u.local)) throw new SyntaxError("重複名稱 "+u.local);
            locals.add(u.local);
            return item.def.name+(item.def.name===u.local ? "" : " as "+u.local);
          });
          const origin=rustPath(provider);
          const base=implementation===undefined ? requestTypes(provider,types,origin) : undefined;
          const key=origin+"::{"+fields.join(",")+"}";
          const digest=Bun.CryptoHasher.hash("sha256",key,"hex").slice(0,20);
          if (mixed) {
            const lines:string[]=[],erased:string[]=[];
            for (const [i,{item}] of resolved.entries()) {
              const def=item.def;
              if (!projectableUnit(def)) { erased.push(fields[i]); continue; }
              const spec=provideEnum(def,rustPath(provider,def.name),def.enumBody,undefined);
              lines.push('export { '+fields[i]+' } from '+JSON.stringify(spec)+';');
            }
            lines.push('export type { '+erased.join(", ")+' } from '+JSON.stringify(base)+';');
            const output=short ? join(dirname(dest),short+".exports.ts") :
              target(provider.file).replace(/\.ts$/,"."+digest+".exports.ts");
            const spec=dependencyPaths.request(resolve(file),short ? key+"::@exports" : "mixed:"+key,output,()=>lines.join("\n")+"\n");
            if (publicScope(scope)) for (const local of locals) register(resolve(file),rustPath(scope,local),resolve(file));
            return ["export * from "+JSON.stringify(short ? "./"+short+".exports" : spec)+";"];
          }
          const projection=short ? join(dirname(dest),short+".d.ts") :
            target(provider.file).replace(/\.ts$/,"."+digest+".types.d.ts");
          const spec=typePaths.request(resolve(file),short ? key+"::@self" : key,projection,()=>{
            if (base) return "export type { "+fields.join(", ")+" } from "+JSON.stringify(base)+";\n";
            const source=JSON.stringify(modulePath(projection,target(provider.file)));
            return projections.map((params,i)=>{
              const {item,u}=resolved[i];
              if (!params?.length) return "export type { "+fields[i]+" } from "+source+";\n";
              const head=params.map(param=>param+" = unknown").join(", ");
              return "export type "+u.local+"<"+head+"> = import("+source+")."+item.def.name+
                "<"+params.join(", ")+">;\n";
            }).join("");
          });
          if (publicScope(scope)) for (const local of locals) register(resolve(file),rustPath(scope,local),resolve(file));
          return ["export type * from "+JSON.stringify(short ? "./"+short : spec)+";"];
        }
      }
      // An ES reexport alone does not create a local binding. Keep an
      // import if any sibling is needed by code, another use or a variant.
      if (!block && !nested.length && !modules.length) {
        const local=new Set(scope.references);
        for (const u of uses) {
          const prefix=u.glob ? u.path : u.path.slice(0,-1);
          for (const part of prefix) local.add(part);
          if (u.path.length && u.path.at(-1)!==u.local) local.add(u.path.at(-1)!);
        }
        for (const {use} of scope.locals) for (const part of use.path) local.add(part);
        const needed=new Set<Scope>();
        for (const {u,item} of resolved) {
          if (!u.vis || u.glob || item.variant || local.has(u.local)) needed.add(item.via);
        }
        for (const {u,item} of resolved) {
          if (!needed.has(item.via) && !item.def.module && u.local!=="_") directExports.add(item);
        }
      }
      // Resolve the entire group before choosing a backing enum binding.
      // A sysroot module or local facade can expose an enum in separate
      // use trees. Keep the original discriminants and import its type once.
      if (!block && !nested.length) for (const {u,item,original} of resolved) {
        const {def}=item;
        const variants=def.variants;
        const standard=standardCrate(original.via.crate);
        if (u.vis || u.glob || u.enumNamespace || item.variant || u.local==="_" || atomicBinding(item) ||
            (!standard && original.via.crate.sourceRoot!==root) ||
            !standardCrate(def.owner.crate) || !def.unitOnly || !variants?.length || variantModules.has(def) ||
            !resolved.some(entry=>entry.item.def===def && !entry.u.vis && (entry.u.glob || entry.item.variant)) ||
            variants.some(v=>v===def.name || tsName(v)!==v) || tsName(def.name)!==def.name) continue;
        const source=externalEnum(item,true);
        if (!source) continue;
        const route=rustPath(original.via,original.name);
        const key=route+"::";
        const path=standard ? join(out,"@deps","sysroot-"+route.replaceAll("::","/")+".variants.ts") :
          target(original.via.file).replace(/\.ts$/,"."+[...original.via.inline,original.name].join(".")+".variants.ts");
        const spec=dependencyPaths.request(resolve(file),key,path,()=>
          "import { "+def.name+" } from "+JSON.stringify(source)+";\n"+
          "export { "+def.name+" };\n"+variants.map(v=>"export const "+v+" = "+def.name+"."+v+";\n").join(""),key);
        variantModules.set(def,JSON.stringify(spec));
      }
      for (const {u,item} of resolved) {
        if (!u.enumNamespace && !block && !nested.length && !u.glob && u.local!=="_" && !item.variant &&
            item.def.kind==="enum" && item.via!==scope &&
            (item.via.crate.sourceRoot===root ? !item.via.inline.length : externalEnum(item,false))) {
          const spec=specifier(item.via,item,false);
          enumBindings.set(spec+"::"+(item.via.crate.sourceRoot===root ? item.name : item.def.name),tsName(u.local));
        }
      }
      // A referenced type has the same declaration and arity constraints
      // whether it was named explicitly or brought in by a private glob.
      const associatedImports:string[]=[];
      const paired=new Set<string>();
      const compactTypes=resolved.some(({u,item})=>item.def.derive && directives.derives?.has(u.local)) &&
        (directives.runtimeGroup||resolved.some(({u})=>u.group!==undefined && directives.typeUses?.has(u.local)));
      if (aliases && managed && !nested.length && !block) for (const {u,item} of resolved) {
        if (u.vis || u.glob || !item.def.derive || !directives.derives?.has(u.local) ||
            directives.valueUses?.has(u.local) || directives.typeUses?.has(u.local)) continue;
        if (resolved.some(other=>!other.u.vis && !other.u.glob && other.u.local===u.local &&
            other.item.def.kind==="trait" && other.item.def.vis==="pub" &&
            other.item.def.owner.crate.sourceRoot===root && !other.item.def.inferred && !other.item.def.generated))
          paired.add(u.local);
      }
      function enableLocalTypeGroup() {
        const base="@"+basename(dest,".ts");
        directives.localTypeGroup={path:"./"+base,write:body=>{
          if (body.includes(' from "'+compatSpecifier+'";')) runtimeCompatUsers.add(resolve(file));
          typePaths.request(resolve(file),rustPath(scope,dynamic ? "@use."+dynamic.name : "@use"),join(dirname(dest),base+".d.ts"),()=>body);
        }};
      }
      if (signatureGroups.size || (!block && !nested.length && resolved.some(({u,item})=>
          u.selfImport && !u.vis && packageModules.get(u.local)?.spec.startsWith("crate-types/") &&
          item.def.module?.crate===scope.crate))) directives.signatureGroup=body=>{
        // Keep the same local path across consumers of the same type exports.
        // A short digest is only a filename. Check the entire body before reuse.
        const hash=Bun.CryptoHasher.hash("sha256",body,"hex");
        for (let length=8;length<=hash.length;length+=4) {
          const base="@"+hash.slice(0,length);
          const path=join(dirname(dest),base+".d.ts");
          if (signatureFiles.has(path) && signatureFiles.get(path)!==body) continue;
          if (existsSync(path) && readFileSync(path,"utf8")!=="// Generated by rc2ts.\n"+body) continue;
          return {path:"./"+base,write(){
            signatureFiles.set(path,body);
            if (body.includes(' from "'+compatSpecifier+'";')) runtimeCompatUsers.add(resolve(file));
            typePaths.request(resolve(file),rustPath(scope,"@signature"),path,()=>body);
          }};
        }
        throw new SyntaxError("型別轉出路徑衝突 "+dest);
      };
      if ((directives.markerBounds || (directives.helperDerives?.size || directives.enumSymbols) && managed && aliases) && !block && !nested.length) enableLocalTypeGroup();
      // Retain the defining path of a constant used by a derive helper.
      // A type declaration cannot substitute for its value in executable code.
      const helperNames=new Set(directives.helperConstants);
      function helperConstant(item:Resolved,local:string,vis:Visibility) {
        if (!helperNames.has(local)) return false;
        const {def}=item;
        if (!aliases || !managed || block || nested.length || vis || item.variant ||
            def.kind!=="const" || def.inferred || def.external || def.foreign || def.owner.inline.length ||
            def.owner.crate.sourceRoot!==root || tsName(def.name)!==def.name || !directives.valueUses ||
            directives.valueUses.has(local) || directives.typeUses?.has(local))
          throw new SyntaxError("無法確認僅供屬性使用的常數 "+local);
        const id=rustPath(def.owner,def.name);
        const output=target(def.owner.file).replace(/\.ts$/,"."+def.name+".const.d.ts");
        const spec=typePaths.request(resolve(file),id,output,()=>
          "export type "+def.name+" = "+JSON.stringify(id)+";\n",rustPath(item.via,item.name));
        const group=erasedGroups.get(spec) ?? [];
        group.push(def.name+(local===def.name ? "" : " as "+tsName(local)));
        erasedGroups.set(spec,group);
        helperNames.delete(local);
        return true;
      }
      function emitType(item:Resolved,u:Pick<Use,"local"|"vis"|"extern"|"group">) {
        const arities=directives.typeUses?.get(u.local);
        const {def,via}=item;
        // A type-only use can reference a crate-visible ordinal enum in
        // another module of this crate. Never make its private route public.
        if(arities&&aliases&&managed&&!block&&!nested.length&&!u.vis&&!u.extern&&!item.variant&&
           !directives.valueUses?.has(u.local)&&def.kind==="enum"&&def.vis==="crate"&&def.unitOnly&&def.enumBody&&
           def.owner===via&&via.crate===scope.crate&&via.crate.sourceRoot===root&&!via.inline.length&&
           !def.generated&&!def.inferred&&!def.expansion&&!def.sharedName&&!def.external&&
           def.parameters?.length===0&&!def.lifetimes&&load(via.file)===undefined){
          validateDeclaration(def,u.local,arities);
          const id=rustPath(via,def.name),output=target(via.file).replace(/\.ts$/,"."+def.name+".enum.ts");
          const spec=enumPaths.request(resolve(file),id,output,()=>projectUnit(def,def.enumBody!,id));
          const group=erasedGroups.get(spec)??[];
          group.push(def.name+(def.name===u.local?"":" as "+tsName(u.local)));
          erasedGroups.set(spec,group);
          return true;
        }
        if (def.dynamicBounds && !dynamic && arities && aliases && managed && !block && !nested.length &&
            !u.vis && !directives.valueUses?.has(u.local) && !item.variant && load(def.owner.file)===undefined) {
          validateDeclaration(def,u.local,arities);
          const spec=dynamicType(def),group=erasedGroups.get(spec) ?? [];
          group.push(def.name+(def.name===u.local ? "" : " as "+tsName(u.local)));
          erasedGroups.set(spec,group);
          return true;
        }
        const tuple=tupleTypes.get(def),methods=enumMethods.get(def);
        if (tuple || methods) {
          if (!arities || block || nested.length || u.vis || directives.valueUses?.has(u.local))
            throw new SyntaxError("列舉投影只能用於型別 "+u.local);
          validateDeclaration(def,u.local,arities);
          let spec=tuple;
          if (methods) {
            const ref=compilerType(reference(def),false);
            if (!ref || ref.arity || ref.lifetimes) throw new SyntaxError("無法確認列舉方法 "+u.local);
            // Different consumers may require different subsets of methods.
            const output=target(file).replace(/\.ts$/,"."+def.name+".accessors.d.ts");
            spec=typePaths.request(resolve(file),rustPath(scope,"@"+def.name+"Methods"),output,()=>
              "export type "+def.name+" = import("+JSON.stringify(ref.spec)+")."+def.name+" & {\n"+
              [...methods].map(([id,ty])=>"    "+id+"(): "+ty+";").join("\n")+"\n};\n");
          }
          if (!spec) throw new SyntaxError("缺少列舉型別宣告 "+u.local);
          const group=erasedGroups.get(spec) ?? [];
          group.push(def.name+(def.name===u.local ? "" : " as "+tsName(u.local)));
          erasedGroups.set(spec,group);
          return true;
        }
        const parent=directives.supertraits?.get(u.local);
        if (parent) {
          if (u.vis || block || nested.length || !arities || directives.valueUses?.has(u.local) || def.kind!=="trait")
            throw new SyntaxError("父 trait 只能用於型別 "+u.local);
          validateDeclaration(def,u.local,arities);
          if (parent==="translated") {
            const spec=JSON.parse(specifier(via,item));
            const group=erasedGroups.get(spec) ?? [];
            group.push(item.name+(item.name===u.local ? "" : " as "+tsName(u.local)));
            erasedGroups.set(spec,group);
            return true;
          }
          const source=accessorTrait(def);
          const spec="traits/"+rustPath(via).replaceAll("::","/");
          externalTypes.request(resolve(file),{module:spec,pkg:"compiler",source,name:def.name,local:item.name});
          const group=erasedGroups.get(spec) ?? [];
          group.push(item.name+(item.name===u.local ? "" : " as "+tsName(u.local)));
          erasedGroups.set(spec,group);
          return true;
        }
        const required=directives.associated?.get(u.local);
        if (required) {
          if (!managed || !aliases || block || nested.length || u.vis || arities || !required.size ||
              def.kind!=="trait" || !def.associatedBody || def.owner.crate.sourceRoot!==root ||
              def.owner.inline.length || def.generated || def.expansion || directives.valueUses?.has(u.local))
            throw new SyntaxError("無法解析關聯型別 trait "+u.local);
          const body=associatedTypes(def.name,def.associatedBody,required);
          const dir=dirname(target(def.owner.file));
          const output=join(dir,def.name+".d.ts");
          if (existsSync(join(dirname(def.owner.file),def.name+".rs"))) throw new SyntaxError("關聯型別模組衝突 "+def.name);
          typePaths.request(resolve(file),rustPath(def.owner,def.name),output,()=>body);
          const path=relative(dirname(target(file)),join(dir,def.name)).split(sep).join("/");
          const binding=directives.associatedIndex ? (directives.supertraits ? "import type { usize, Types }" : "import { usize, Types }") : "import type { Types }";
          enableLocalTypeGroup();
          associatedImports.push(binding+' from '+JSON.stringify(path.startsWith(".") ? path : "./"+path)+';');
          return true;
        }
        const atomic=atomicBinding(item);
        if (atomic) {
          if (arities && atomic.startsWith("Ordering.")) throw new SyntaxError("匯入項目不是型別 "+u.local);
          if (arities && (arities.size!==1 || !arities.has(0) || [...directives.lifetimeUses?.get(u.local) ?? []].some(n=>n!==0)))
            throw new SyntaxError("原子型別不接受泛型參數 "+u.local);
          return false;
        }
        if (arities && !def.external && (item.variant || !["struct","enum","type","trait","union"].includes(def.kind))) {
          throw new SyntaxError("匯入項目不是型別 "+u.local);
        }
        if (!u.vis && compatPath(def)) return false;
        // An inline facade can forward a struct as a type when no
        // constructor is visible outside the dependency crate.
        if (nested.length && !block && directives.onlyUses && u.vis && !u.extern && u.local!=="_" &&
            (def.braced || def.restrictedConstructor) && !def.companionValue && !def.companionMacro && !def.defaults && !def.appliedDefaults &&
            packageRoots.has(def.owner.crate.sourceRoot)) {
          const ref=packageType(item);
          if (ref) {
            const args=Array.from({length:ref.lifetimes+ref.arity},(_,i)=>"$T"+i);
            const generics=args.length ? "<"+args.join(", ")+">" : "";
            declarations.push("export type "+tsName(u.local)+generics+" = import("+JSON.stringify(ref.spec)+")."+item.name+generics+";");
            return true;
          }
        }
        const exportAlias=u.vis==="pub" && def.kind==="type" && directives.valueUses &&
          !directives.valueUses.has(u.local) && u.local!=="_";
        if ((!u.vis || exportAlias) && (arities?.size || exportAlias) &&
            !(def.lifetimes && directives.valueUses?.has(u.local)) && !block && !nested.length && !u.extern && !directives.fieldReads?.has(u.local) &&
            (packageRoots.has(def.owner.crate.sourceRoot) || standardCrate(def.owner.crate))) {
          // A compiler facade can rename a public dependency type. Use
          // its canonical public definition, never a private package path.
          const provider=via.crate.sourceRoot===root && !u.vis && publicScope(def.owner)
            ? reference(def) : item;
          const ref=packageType(provider,arities);
          if (ref) {
            const lifetimes=directives.lifetimeUses?.get(u.local);
            if (arities && (lifetimes?.size!==1 || !lifetimes.has(ref.lifetimes)))
              throw new SyntaxError("無法確認套件生命週期參數 "+u.local);
            const binding=provider.name+(provider.name===u.local ? "" : " as "+tsName(u.local));
            if (arities) {
              const group=erasedGroups.get(ref.spec) ?? [];
              group.push(binding);
              erasedGroups.set(ref.spec,group);
            }
            if (exportAlias) {
              const group=typeExports.get(ref.spec) ?? [];
              group.push(binding);
              typeExports.set(ref.spec,group);
              if (publicScope(scope)) register(resolve(file),rustPath(scope,u.local),resolve(file));
            }
            return true;
          }
        }
        if (arities && (def.vis==="crate" || (def.vis==="pub" && item.vis==="crate")) &&
            def.owner.crate===scope.crate && via.crate===scope.crate &&
            via!==scope && !u.vis && !u.extern && !block && !nested.length && aliases && managed &&
            !directives.valueUses?.has(u.local) && !directives.payloadTypes?.has(u.local) &&
            !directives.fieldReads?.has(u.local)) {
          const ref=compilerType(item,false,"crate-types");
          if (ref) {
            validateDeclaration(def,u.local,arities);
            const group=erasedGroups.get(ref.spec) ?? [];
            group.push(item.name+(item.name===u.local ? "" : " as "+tsName(u.local)));
            erasedGroups.set(ref.spec,group);
            return true;
          }
        }
        // typeUses already excludes value references in the parsed items.
        // scope.qualified also contains uses in unrelated, untranslated bodies.
        if (arities && !providers.has(def) && !u.vis && !u.extern && !block && !nested.length && !item.variant &&
            aliases && managed && via!==scope && !def.owner.inline.length &&
            def.owner.crate.sourceRoot===root && def.vis==="pub" && !def.inferred &&
            !def.generated && (!def.foreign || def.foreignType) && !def.external && !directives.valueUses?.has(u.local) &&
            ["struct","enum","type"].includes(def.kind) && (def.expansion || load(via.file)===undefined ||
              def.owner===via&&variantAlias(load(via.file),def))) {
          const generic=defaultedType(def,directives.traitTypes?.has(u.local) && !item.route &&
            item.name===def.name && item.vis==="pub" ? rustPath(via,item.name) : undefined);
          if (generic) {
            if ([...arities].some(n=>n<generic.minimum || n>generic.arity) ||
                [...directives.lifetimeUses?.get(u.local) ?? []].some(n=>n!==0) ||
                directives.fieldReads?.has(u.local)) throw new SyntaxError("無法確認泛型宣告 "+u.local);
            const group=erasedGroups.get(generic.spec) ?? [];
            group.push(def.name+(def.name===u.local ? "" : " as "+tsName(u.local)));
            erasedGroups.set(generic.spec,group);
            return true;
          }
          validateDeclaration(def,u.local,arities);
          const valueType=directives.payloadTypes?.has(u.local);
          const local=tsName(u.local)+(valueType ? "Value" : "");
          if (valueType && occupied.has(local)) throw new SyntaxError("列舉資料型別名稱衝突 "+local);
          const types=declaredTypes(def.owner);
          if (!types.has(def.name)) throw new SyntaxError("無法宣告型別 "+def.name);
          // A group can combine reexports from different files or aliases
          // replaced individually as their definitions become available.
          if (u.group!==undefined && !item.route && !def.expansion && !valueType &&
              resolved.some(other=>other.u!==u && other.u.group===u.group && !other.u.vis &&
                other.item.via===via && (via!==def.owner || via!==other.item.def.owner ||
                  (def.aliasHeader && def.parameters?.length) ||
                  (other.item.def.aliasHeader && other.item.def.parameters?.length)) &&
                directives.typeUses?.has(other.u.local))) {
            const ref=compilerType(item,false);
            if (ref) {
              const group=erasedGroups.get(ref.spec) ?? [];
              group.push(item.name+(item.name===local ? "" : " as "+local));
              erasedGroups.set(ref.spec,group);
              return true;
            }
          }
          // Direct definitions can share one declaration file.
          const grouped=via===def.owner && !item.route && u.group!==undefined && resolved.some(other=>
            other.u!==u && other.u.group===u.group && other.item.via===via && other.item.def.owner===via &&
            !other.item.route && !other.u.vis && directives.typeUses?.has(other.u.local));
          const name=item.route ?? rustPath(via,grouped ? undefined : item.name);
          const members=grouped ? resolved.filter(other=>other.u.group===u.group && other.item.via===via &&
            other.item.def.owner===via && !other.item.route && !other.u.vis && directives.typeUses?.has(other.u.local))
            .map(other=>other.item.name) : [item.name];
          const alias=(directives.traitTypes?.has(u.local) || directives.helperDerives?.size) && !grouped && !item.route && !def.expansion &&
              item.name===def.name && item.vis==="pub" ? name :
            compactTypes && !item.route ? rustPath(via)+"::{"+members.join(", ")+"}" : undefined;
          const spec=appliedType(def) ?? requestTypes(def.owner,types,name,alias);
          if (directives.methodImpl?.inline.has(u.local) && !valueType) {
            directives.methodImpl.inline.set(u.local,"import("+JSON.stringify(spec)+")."+def.name);
            return true;
          }
          const group=erasedGroups.get(spec) ?? [];
          group.push(def.name+(def.name===local ? "" : " as "+local));
          erasedGroups.set(spec,group);
          return true;
        }
        return false;
      }
      const namespaces=new Map<string,string>();
      for (const {u,item,original} of resolved) {
        const localDef=localDeclarations.get(u);
        if (localDef) {
          const arities=directives.typeUses?.get(u.local);
          if (block || nested.length || !arities || directives.valueUses?.has(u.local) ||
              item.def!==localDef || localDef.owner!==scope || scope.names.get(u.local)!==localDef)
            throw new SyntaxError("同模組型別不能當作值使用 "+u.local);
          validateDeclaration(localDef,u.local,arities);
          const output=target(scope.file).replace(/\.ts$/,".types.d.ts");
          requestTypes(scope,declaredTypes(scope),rustPath(scope,localDef.name));
          const path=modulePath(dest,output.replace(/\.d\.ts$/,""));
          const group=erasedGroups.get(path) ?? [];
          group.push(u.local);
          erasedGroups.set(path,group);
          enableLocalTypeGroup();
          continue;
        }
        const table=tableModules.get(u.local);
        if (table && item.def.module===table.via && !block && !nested.length && !u.vis && !u.glob &&
            !wholeModules.has(u.local) && !enumModules.has(u.local) && !packageModules.has(u.local) && !stringModules.has(u.local)) {
          const local=moduleName(scope,u.local);
          if (names.has(local)) throw new SyntaxError("常數模組名稱衝突 "+local);
          names.add(local);
          rebind(scope,u.local,u.vis,item);
          emittedTables.add(u.local);
          declarations.push("import * as "+local+" from "+JSON.stringify(modulePath(dest,target(table.provider.file)))+";");
          continue;
        }
        const strings=stringModules.get(u.local);
        if (strings && !block && !nested.length && !u.vis && !u.glob && item.def.module===strings.via &&
            !wholeModules.has(u.local) && !enumModules.has(u.local) && !packageModules.has(u.local)) {
          const local=moduleName(scope,u.local);
          if (names.has(local)) throw new SyntaxError("字串模組名稱衝突 "+local);
          names.add(local);
          rebind(scope,u.local,u.vis,item);
          // Keep each consumer's subset separate. A crate-only binding must
          // never be added to the namespace used by a downstream crate.
          const lines:string[]=[],fields:string[]=[];
          for (const [name,def] of strings.members) {
            const key="$"+local+"$"+name;
            lines.push("import { "+def.name+" as "+key+" } from "+JSON.stringify(stringProvider(def))+";");
            fields.push(name+": "+key);
          }
          lines.push("export const "+local+" = { "+fields.join(", ")+" } as const;");
          stringBindings.set(local,lines.join("\n"));
          continue;
        }
        const projected=enumModules.get(u.local);
        if (projected && !strings && item.def.module && !u.vis && !u.glob && !block && !nested.length &&
            !wholeModules.has(u.local)) {
          rebind(scope,u.local,u.vis,item);
          const typeModule=packageModules.get(u.local);
          const rootAlias=moduleName(scope,u.local);
          if (typeModule && !projected.has(rootAlias)) {
            if (typeModule.source!==item.def.module || names.has(rootAlias))
              throw new SyntaxError("型別命名空間衝突 "+rootAlias);
            names.add(rootAlias);
            declarations.push("import type * as "+rootAlias+" from "+JSON.stringify(typeModule.spec)+";");
          }
          for (const [alias,{via,members}] of projected) {
            if (names.has(alias) || (alias!==u.local && explicit.has(alias)))
              throw new BindingConflict("列舉命名空間名稱衝突 "+alias);
            names.add(alias);
            const owner=members.values().next().value!.def.owner;
            const types=alias===rootAlias ? typeModule?.spec : undefined;
            const typePrefix=via.crate===scope.crate ? "crate-types/" : "types/";
            if (types && types!==typePrefix+rustPath(via).replaceAll("::","/"))
              throw new SyntaxError("型別命名空間衝突 "+alias);
            const direct=!types && [...members].every(([name,{def,variant}])=>!variant && name===def.name && def.owner===owner);
            const spec=(types?.startsWith("crate-types/") ? "crate/" : "")+rustPath(direct ? owner : via).replaceAll("::","/");
            for (const [local,{def,variant}] of members) {
              if (def.applied) {
                const spec=appliedType(def,true);
                if (!spec) throw new SyntaxError("無法載入列舉別名 "+local);
                requestNamespace(spec,{via,local,types});
                continue;
              }
              const variantType=!!def.expandedEnum && def.layout==="tuple" && !variant;
              const view=direct && !variantType ? undefined : {via:direct ? owner : via,local,variant,types,variantType};
              if (variantType) runtimeCompatUsers.add(resolve(file));
              if (!enumProvider(reference(def),{qualified:true,view,callPath:alias+"."+local}))
                throw new SyntaxError("無法載入列舉 "+def.name);
            }
            declarations.push("import * as "+alias+" from "+JSON.stringify(spec)+";");
          }
          continue;
        }
        if (u.enumNamespace) {
          const spec=dependencyNamespaces.get(u) ?? rustPath(item.via).replaceAll("::","/");
          if (namespaces.get(u.local)===spec) continue;
          if (namespaces.has(u.local) || names.has(u.local)) throw new BindingConflict("列舉命名空間名稱衝突 "+u.local);
          namespaces.set(u.local,spec);
          names.add(u.local);
          declarations.push("import * as "+u.local+" from "+JSON.stringify(spec)+";");
          continue;
        }
        if (u.glob) {
          if (item.def.inferred) throw new SyntaxError((item.def.inferred.startsWith("build.rs") ? "需要建置產物 " : "需要程序巨集展開 ") + item.def.inferred);
          const dep=item.def.module;
          if (aliases && managed && !block && !scope.parent && !scope.names.size &&
              !modules.length && uses.length===1 && u.vis==="pub" && dep && !dep.parent &&
              dep.crate!==scope.crate && dep.crate.sourceRoot===root && !item.route) star=dep;
          // A private module glob introduces names lazily. Resolve the
          // paths read by this translation, including block enum globs,
          // without requiring all sibling implementations to be ready.
          const requested=dep && !u.vis && !nested.length && !block && aliases && managed &&
            dep.crate.sourceRoot===root && dep!==scope && directives.globReferences?.size &&
            (directives.methodImpl || load(dep.file)===undefined) ? directives.globReferences : undefined;
          const orders=item.def.external && atomicBinding(item)==="Ordering" ? atomicOrders : undefined;
          for (const name of requested ?? orders ?? globNames(item)) {
            if (explicit.has(name) || names.has(name)) continue;
            const found = member(item, name, new Set());
            if (!found) continue;
            if (!visible(found, scope)) {
              if (requested) hiddenGlobNames.add(name);
              continue;
            }
            if (dep && (requested || helperNames.has(name))) globSources.set(found,dep);
            const previous = globs.get(name);
            if (previous && !sameBinding(previous.item,found)) ambiguous.add(name);
            else if (!previous || widerBinding(globBinding(scope,name,previous.vis,previous.item),
                                                globBinding(scope,name,u.vis,found))) {
              globs.set(name, {item:found, vis:u.vis});
            }
          }
        } else {
          const pair=paired.has(u.local);
          const key=pair && item.def.derive ? "$"+u.local :
            item.def.module && !block && !u.vis ? moduleName(scope,u.local) : u.local;
          if (key !== "_" && names.has(key)) throw new SyntaxError("重複名稱 " + u.local);
          names.add(key);
          rebind(scope, u.local, u.vis, item);
          if (pair && item.def.derive) directives.enumSymbols?.aliases.set(u,key);
          if (directives.enumSymbols?.modules.has(u.local)) {
            if (u.vis || block || nested.length || !item.def.module || !directives.valueUses ||
                directives.valueUses.has(u.local) || directives.typeUses?.has(u.local))
              throw SyntaxError("symbol namespace still referenced "+u.local);
            continue;
          }
          const signatureGroup=signatureGroups.get(u);
          if (signatureGroup) {
            const group=erasedGroups.get(signatureGroup) ?? [];
            group.push(original.name+(original.name===u.local ? "" : " as "+u.local));
            erasedGroups.set(signatureGroup,group);
            continue;
          }
          if (directives.emptyVectors?.has(u.local)) {
            const def=item.def,crate=def.owner.crate;
            if (u.vis || block || nested.length || item.variant || def.kind!=="struct" || def.name!=="ThinVec" ||
                def.parameters?.length!==1 || crate.name!=="thin_vec" || def.owner!==rootScope(crate) ||
                !def.owner.emptyConstructors?.has(def.name) || !packages.get("thin-vec")?.some(p=>p.dir===crate.sourceRoot) ||
                !directives.compat || tsName(key)!==key)
              throw new SyntaxError("無法確認空向量 "+u.local);
            validateDeclaration(def,key,directives.signatureArities?.get(u.local) ?? new Set([1]));
            directives.compat.add(key==="Vec" ? "Vec" : "Vec as "+key);
            continue;
          }
          if (!u.vis && !block && !nested.length && appliedValues.get(u.local)===item.def) {
            const spec=appliedType(item.def,true);
            if (!spec) throw new SyntaxError("無法載入列舉別名 "+u.local);
            const arities=directives.signatureArities?.get(u.local);
            if (arities) validateDeclaration(item.def,u.local,arities);
            const name=item.def.name;
            declarations.push("import { "+name+(name===key ? "" : " as "+tsName(key))+" } from "+JSON.stringify(spec)+";");
            continue;
          }
          const symbols=directives.symbols?.get(u.local);
          if (symbols && !u.vis && !block && !nested.length && item.def.module) {
            const entries=[...symbols].map(([id,text])=>id+": "+JSON.stringify(text));
            declarations.push("const "+tsName(key)+" = { "+entries.join(", ")+" } as const;");
            continue;
          }
          if (directives.symbols && !u.vis && !block && !nested.length && resolveItems.isSymbol?.(u) &&
              !directives.valueUses?.has(u.local)) {
            validateDeclaration(item.def,u.local,directives.typeUses?.get(u.local) ?? new Set([0]));
            declarations.push("type "+tsName(key)+" = string;");
            continue;
          }
          if (directives.displayRecord && u.local==="fmt") {
            if (!managed || !aliases || nested.length || block || u.vis || item.name!=="fmt" ||
                !item.def.module || !standardCrate(item.def.owner.crate) ||
                !["Formatter","Result","Debug","Display"].every(id=>{
                  const ref=member(item,id,new Set());
                  return ref && standardCrate(ref.def.owner.crate) && visible(ref,scope);
                })) throw new SyntaxError("無法確認標準格式化模組 "+u.path.join("::"));
            continue;
          }
          const projection=parentTypes.get(u);
          if (projection) {
            const arities=directives.typeUses?.get(u.local);
            if (arities) validateDeclaration(item.def,u.local,arities);
            const spec=JSON.stringify(projection);
            (directives.compositeImports ??= new Set()).add(spec);
            const group=groups.get(spec) ?? [];
            group.push("type "+item.name+(item.name===key ? "" : " as "+tsName(key)));
            groups.set(spec,group);
            continue;
          }
          if (directives.flagCalls?.has(u.local)) {
            const {def}=item,invocation=def.flags;
            const info=verifiedFlags(def),arities=directives.signatureArities?.get(u.local);
            if (!invocation || !info || !aliases || !managed || block || nested.length || u.vis ||
                item.variant || def.owner===scope || load(def.owner.file)!==undefined ||
                tsName(key)!==key || (arities && (arities.size!==1 || !arities.has(0))))
              throw new SyntaxError("無法確認旗標匯入 "+u.local);
            checkSimilarity(def.name,invocation.source,info.ts);
            requestTypes(def.owner,declaredTypes(def.owner),rustPath(def.owner,def.name));
            const path=target(def.owner.file).replace(/\.ts$/,"."+def.name+".flags.ts");
            const spec=dependencyPaths.request(resolve(file),rustPath(def.owner,def.name),path,
              ()=>info.ts,
              rustPath(item.via,item.name).replaceAll("::","/"));
            declarations.push("import * as "+key+" from "+JSON.stringify(spec)+";",
              "type "+key+" = ReturnType<typeof "+key+".empty>;");
            continue;
          }
          const requested=directives.recordConstants?.get(u.local),record=item.def;
          const storage=record.scalarRecord,owner=record.owner;
          if (requested && storage && aliases && managed && !block && !nested.length && !u.vis &&
              owner!==scope && owner.crate.sourceRoot===root && !owner.inline.length && record.vis==="pub" &&
              !record.generated && !record.inferred && !record.expansion && load(owner.file)===undefined) {
            const members=owner.recordMembers?.get(record.name);
            if (!members || [...requested].some(id=>!members.has(id))) throw new SyntaxError("未匯出結構常數 "+u.local);
            const arities=directives.signatureArities?.get(u.local);
            if (arities) validateDeclaration(record,u.local,arities);
            const types=declaredTypes(owner),identity=rustPath(owner,record.name);
            if (!types.has(record.name)) throw new SyntaxError("無法確認結構宣告 "+identity);
            const path=target(owner.file).replace(/\.ts$/,"."+record.name+".constants.ts");
            const declarations=target(owner.file).replace(/\.ts$/,".types.d.ts");
            requestTypes(owner,types,identity);
            const spec=dependencyPaths.request(resolve(file),identity,path,()=>
              recordModule(record.name,storage,members,modulePath(path,declarations.replace(/\.d\.ts$/,".ts"))),
              rustPath(item.via,item.name).replaceAll("::","/"));
            const group=groups.get(JSON.stringify(spec)) ?? [];
            group.push(record.name+(record.name===key ? "" : " as "+tsName(key)));
            groups.set(JSON.stringify(spec),group);
            continue;
          }
          if (projectedSelf.has(u)) continue;
          const grouped=indexGroups.get(u);
          if (emitIndex(item.def,u.local,key,u.vis,grouped?.via,grouped?.name,groupedTypes.get(u))) continue;
          if (directives.bugCalls?.has(u.local)) {
            const def=item.def;
            if (u.vis || block || nested.length || def.kind!=="macro" || def.owner.crate.sourceRoot!==root ||
                rustPath(def.owner,def.name)!=="rustc_span::macros::bug" || def.inferred || def.generated || !directives.compat)
              throw new SyntaxError("尚未支援的錯誤巨集 "+u.local);
            directives.compat.add(u.local==="bug" ? "bug" : "bug as "+u.local);
            continue;
          }
          if (pair && item.def.kind==="trait") {
            const def=item.def;
            const origin=rustPath(def.owner);
            const spec=typePaths.request(resolve(file),rustPath(def.owner,def.name),
              target(def.owner.file).replace(/\.ts$/,"."+[...def.owner.inline,def.name].join(".")+".trait.d.ts"),
              ()=>opaqueDeclarations(origin,new Map([[def.name,[]]])));
            erasedGroups.set(spec,[def.name+(def.name===u.local ? "" : " as "+tsName(u.local))]);
            continue;
          }
          if (u.extern && !u.vis && !scope.references.has(u.local)) continue;
          if (helperConstant(item,u.local,u.vis)) continue;
          // Verify the definition and the use site before erasing a
          // compile-time binding. Never turn a runtime use into a type.
          if (item.def.derive && !u.vis && !block && !nested.length && !u.extern &&
              directives.derives?.has(u.local) && (pair || !scope.references.has(u.local))) {
            const provider=item.def.owner.crate;
            if (!aliases || !managed || provider.sourceRoot!==root) throw new SyntaxError("需要可產生 derive 宣告的鏡像輸出");
            // Keep grouped derives together only when their resolved
            // declarations share the same proc-macro crate.
            const grouped=directives.helperDerives?.size && u.group!==undefined && resolved.some(other=>other.u!==u && other.u.group===u.group &&
              other.item.def.derive && other.item.def.owner.crate===provider && directives.derives?.has(other.u.local));
            const alias=pair ? "@rc2ts/derive/"+provider.name+"::"+item.def.name :
              grouped ? "derive:"+provider.name :
              (directives.tupleConstructors || directives.helperDerives?.has(u.local)) && !item.def.owner.parent && !load(provider.entry) ?
                rustPath(item.def.owner,item.def.name) :
              directives.vectorWrapper ? "derive:"+provider.name :
              compactTypes ? "derive:"+provider.name+"::"+item.def.name : undefined;
            const spec=deriveType(provider,alias);
            const table=directives.displayRecord ? displayDerives : erasedGroups;
            const group=table.get(spec) ?? [];
            group.push(item.def.name+(item.def.name===key ? "" : " as "+tsName(key)));
            table.set(spec,group);
            continue;
          }
          if ((!variantModules.has(item.def) || u.vis) && emitType(item,u)) continue;
          emit(item, u.local, u.vis, u);
        }
      }
      // A pure facade can forward the complete ES module only when every
      // exported binding corresponds to a visible Rust item. In particular,
      // pub(crate) and generated TS helpers must not leak through export *.
      if (star && globs.size && [...globs.values()].every(({item})=>starMember(star,item))) {
        const ts=load(star.file);
        if (ts===undefined) throw new SyntaxError("依賴未翻譯 " + relative(root,star.file));
        if (ts && completeExports(ts,globs)) {
          // An exact trailing :: represents the whole module. A literal
          // star in tsconfig paths would also match nonexistent Rust items.
          const spec=rustPath(star)+"::";
          register(scope.file,spec,star.file);
          for (const name of globs.keys()) register(scope.file,rustPath(scope,name),scope.file);
          return ["export * from "+JSON.stringify(spec)+";"];
        }
      }
      for (const name of hiddenGlobNames) if (!globs.has(name))
        throw new SyntaxError("項目不可見 "+name);
      for (const [name, {item:binding, vis}] of globs) {
        if (ambiguous.has(name)) {
          if (scope.references.has(name) || directives.globReferences?.has(name))
            throw new BindingConflict("萬用匯入名稱衝突 " + name);
          continue;
        }
        // Forward only requested private bindings after Rust has settled
        // shadowing and ambiguity. A public glob still needs the whole API.
        if (binding.def.unitStruct && !vis && directives.globReferences &&
            !directives.globReferences.has(name) && !directives.signatureArities?.has(name)) continue;
        const via=globSources.get(binding);
        const projected=!block && !nested.length && tableGlobs.get(name);
        if (projected) {
          if (vis || binding.def!==projected.def || !emittedTables.has(projected.local))
            throw new SyntaxError("常數模組來源衝突 "+name);
          continue;
        }
        const item=via && (binding.def.kind==="trait" || directives.payloadTypes?.has(name))
          ? availableProvider(binding) : binding;
        // A public glob can import a restricted name locally, but cannot
        // increase its visibility when passing it on to another crate.
        const exported=restrictedGlob(scope,vis,item) ? "" : vis;
        rebind(scope, name, exported, item);

        if (helperConstant(item,name,vis)) continue;
        if (allowIndexes && !vis && directives.globReferences?.has(name)) {
          bindIndex(item.def,binding,{local:name,vis});
          if (emitIndex(item.def,name,name,vis,via)) continue;
        }
        if (via && !vis && item.def.unitOnly && !item.variant && !item.def.inferred &&
            !item.def.generated && !item.def.expansion && !item.def.foreign) {
          const definition=reference(item.def);
          if (directives.enumDefaults?.has(name) || directives.enumCalls?.has(name)) {
            // The namespace only forwards the enum. Its companion functions
            // must come from the same individual projection as the value.
            const publicPath=publicScope(via) && item.vis==="pub" && name===item.def.name
              ? rustPath(via,name) : undefined;
            if (!enumProvider(definition,{runtime:true,publicPath}))
              throw new SyntaxError("無法載入列舉方法 "+name);
            emit(definition,name,"");
            continue;
          }
          const view={via,local:name};
          const external=externalEnum(definition,true);
          if (external) requestNamespace(external,view);
          if (external || enumProvider(definition,{qualified:true,view})) {
            const spec=JSON.stringify(rustPath(via).replaceAll("::","/"));
            const group=groups.get(spec) ?? [];
            const binding=name===tsName(name) ? name : name+" as "+tsName(name);
            if (!group.includes(binding)) group.push(binding);
            groups.set(spec,group);
            continue;
          }
        }
        if (!vis && directives.typeUses?.has(name) &&
            emitType(item,{local:name,vis:""})) continue;
        emit(item, name, exported);
      }
      for (const name of helperNames) throw new SyntaxError("缺少屬性常數匯入 "+name);
      for (const [name,calls] of directives.enumCalls ?? []) {
        if (forwardedCalls.has(name)) continue;
        const item=(resolved.find(({u})=>!u.glob && u.local===name) ?? globs.get(name))?.item;
        const spec=item && providers.get(item.def);
        const group=spec && groups.get(spec);
        if (!item || item.variant || !group) throw new SyntaxError("無法匯入列舉方法 "+name);
        verifyMethods(item.def,name,calls);
        for (const id of calls) group.push(id+" as "+tsName(name)+"$"+id);
      }
      for (const name of directives.enumDefaults ?? []) {
        const entry=resolved.find(({u})=>!u.glob && u.local===name) ?? globs.get(name);
        const item=entry?.item;
        const spec=item && providers.get(item.def);
        const method=item && enumDefaults.get(item.def);
        if (!item || item.variant || !spec || !method || !groups.has(spec))
          throw new SyntaxError("尚未實作列舉預設方法 "+name);
        const local=tsName(name),alias=local+"$default";
        // Small enum projections may have no room for an additional
        // export. Keep the call lazy using the verified local binding.
        if (!method.exported) declarations.push("const "+alias+" = () => "+local+"."+method.member+";");
        else if (defaultImports.has(spec)) groups.get(spec)!.push("default as "+alias);
        else defaultImports.set(spec,alias);
      }
      for (const name of directives.inheritedEnums ?? []) {
        const actual=resolved.find(({u})=>!u.glob && u.local===name) ?? globs.get(name);
        const expected=lookup(scope,name,new Set());
        if (!actual || !expected || expected.vis || expected.via!==scope ||
            !sameBinding(actual.item,expected) || !actual.item.def.unitOnly)
          throw new SyntaxError("無法確認父模組列舉 "+name);
      }
      if (directives.methodImpl) {
        const {name,importedReceiver,localTrait}=directives.methodImpl;
        for (const [local,kind] of [[localTrait ? undefined : name,"trait"],[importedReceiver,"struct"]] as const) {
          if (!local) continue;
          const found=resolved.find(({u})=>!u.glob && u.local===local) ?? globs.get(local);
          const def=found?.item.def;
          const receiverType=def && (def.kind==="struct" || def.kind==="type" || (def.kind==="enum" && def.unitOnly));
          if (!found || found.item.variant || (kind==="trait" ? def?.kind!=="trait" : !receiverType))
            throw new SyntaxError("需要匯入 "+kind+" "+local);
        }
      }
      // Extend a verified enum projection with members of the same Rust
      // use group. Keep individual provider paths as dependencies.
      function forward(via:Scope,extra:ForwardMember[]) {
        const key=rustPath(via).replaceAll("::","/");
        const requests=namespaceRequests.get(resolve(file));
        if (!requests || !groups.has(JSON.stringify(key))) return false;
        for (const request of requests) {
          if (typeof request==="string") {
            const split=request.lastIndexOf("::");
            if (request.slice(5,split).replaceAll("::","/")!==key) continue;
            requests.delete(request);
            const local=request.slice(split+2);
            const path=namespaceFile(via);
            requests.add({spec:request,key,local,target:"./"+relative(out,path).split(sep).join("/"),extra});
          } else if (request.key===key) (request.extra ??= []).push(...extra);
          else continue;
          return true;
        }
        return false;
      }
      if (!block && !nested.length && aliases && managed && resolved.length===1 && uses[0].glob &&
          !uses[0].vis && directives.compat?.has("unreachable") && !names.has("unreachable")) {
        const via=resolved[0].item.def.module;
        if (via && !lookup(via,"unreachable",new Set()) &&
            forward(via,[{name:"unreachable",from:compatSpecifier,typeOnly:false}])) {
          groups.get(JSON.stringify(rustPath(via).replaceAll("::","/")))!.push("unreachable");
          directives.compat.delete("unreachable");
        }
      }
      if (!block && !nested.length && aliases && managed && resolved.length && uses[0].group!==undefined &&
          resolved.every(({u,original})=>u.group===uses[0].group && !u.glob && !u.vis &&
            u.local===original.name && original.via===resolved[0].original.via && tsName(u.local)===u.local)) {
        const via=resolved[0].original.via;
        const origin=rustPath(via);
        const spec=JSON.stringify(origin.replaceAll("::","/"));
        const values=groups.get(spec);
        const extra:ForwardMember[]=[];
        const bindings:string[]=[];
        if (values) for (const {u,item} of resolved) {
          const name=u.local;
          if (values.includes(name)) { bindings.push(name); continue; }
          const from=origin+"::"+name;
          const typeOnly=erasedGroups.get("type:"+from)?.join()===name;
          if (!typeOnly && !(item.def.kind==="fn" && groups.get(JSON.stringify(from))?.join()===name)) break;
          extra.push({name,from:typeOnly ? "type:"+from : from,typeOnly});
          bindings.push((typeOnly ? "type " : "")+name);
        }
        if (bindings.length===resolved.length && extra.some(e=>e.typeOnly) && forward(via,extra)) {
          for (const e of extra) if (e.typeOnly) erasedGroups.delete(e.from); else groups.delete(JSON.stringify(e.from));
          groups.set(spec,bindings);
          directives.mixedImport=true;
        }
      }
      if (directives.displayRecord) {
        const model=directives.displayRecord;
        const source="./"+basename(dest,".ts");
        const derived=[...displayDerives].map(([spec,names])=>"import type { "+names.join(", ")+" } from "+JSON.stringify(spec)+";");
        dependencyPaths.request(resolve(file),rustPath(scope,"@derive"),dest.replace(/\.ts$/,".derive.ts"),
          ()=>deriveDisplay(model,source,derived));
        declarations.push("import * as fmt from "+JSON.stringify(source+".derive")+";");
      }
      const bindings=[...groups];
      // Bun removes imports referenced only in the impl signature.
      const erased=[...erasedGroups].map(([spec,names]):[string,string[]]=>[JSON.stringify(spec),names]);
      const mixedImplImports=directives.methodImpl && !directives.methodImpl.localTrait;
      if (mixedImplImports) bindings.push(...erased);
      if (directives.methodImpl || projectedSelf.size || directives.helperConstants?.size) {
        // Restore Rust use order after resolving explicit imports before globs.
        const rank=([,names]:[string,string[]])=>{
          const local=(names.find(n=>!n.startsWith("type ")) ?? names[0]).split(" ").at(-1)!;
          const source=globs.get(local);
          return resolved.findIndex(({u,item})=>u.glob
            ? source && item.def.module===globSources.get(source.item) : u.local===local);
        };
        if (directives.methodImpl || projectedSelf.size) bindings.sort((a,b)=>rank(a)-rank(b));
        if (directives.helperConstants?.size) erased.sort((a,b)=>rank(a)-rank(b));
      }
      const imports=bindings.map(([spec,names])=>{
        const method=defaultImports.get(spec);
        if (!method && directives.compositeImports?.has(spec) && names.every(n=>n.startsWith("type ")))
          return "import type { "+names.map(n=>n.slice(5)).join(", ")+" } from "+spec+";";
        return "import "+(method ? method+", " : "")+"{ "+names.join(", ")+" } from "+spec+";";
      });
      if (!mixedImplImports) for (const [spec,names] of erased)
        imports.push("import type { "+names.join(", ")+" } from "+spec+";");
      for (const [spec,names] of typeExports) declarations.push("export type { "+names.join(", ")+" } from "+JSON.stringify(spec)+";");
      // The Rust name already forwards the enum tag. Keep its extra TS
      // payload types in a closed list so a wildcard cannot leak siblings.
      if (payloadExports.size) {
        const local="@"+basename(dest,".ts")+".exports";
        const lines=[...payloadExports].map(([spec,names])=>"export type { "+names.join(", ")+" } from "+spec+";");
        typePaths.request(resolve(file),rustPath(scope,"@exports"),join(dirname(dest),local+".d.ts"),()=>lines.join("\n")+"\n");
        directives.payloadExports='export type * from "./'+local+'";';
      }
      for (const [spec,names] of forwarded) declarations.push("export { "+names.join(", ")+" } from "+spec+";");
      if (exports.length) declarations.push("export { " + exports.join(", ") + " };");
      if (stringBindings.size) {
        directives.stringImports=(helpers:string[])=>{
          const base="@"+basename(dest,".ts")+".str",lines=[...stringBindings.values()];
          if (helpers.length) {
            runtimeCompatUsers.add(resolve(file));
            lines.push("export { "+helpers.join(", ")+" } from "+JSON.stringify(compatSpecifier)+";");
          }
          dependencyPaths.request(resolve(file),rustPath(scope,base),join(dirname(dest),base+".ts"),()=>lines.join("\n")+"\n");
          const members=[...stringBindings.keys(),...helpers];
          return "import { "+members.join(", ")+" } from "+JSON.stringify("./"+base)+";";
        };
      }
      if (block) for (const [base,{index,fields}] of blockConstants) {
        if (fields.length>1) block[index]="const { "+fields.join(", ")+" } = "+base+";";
      }
      // A failed public reexport must not leave a path behind when a later
      // translation uses the same source file with a private module alias.
      if (publishedModules && aliases && managed && !nested.length && !block) {
        if (pendingAliases.size) publishedModules.set(scope.file,pendingAliases);
        else publishedModules.delete(scope.file);
      }
      return [...imports,...associatedImports, ...declarations];
    };
    if (aliases && managed) {
      resolveItems.compatPath=compatSpecifier;
      resolveItems.cRuntimePath=cRuntimeSpecifier;
    }
    if (aliases && managed) resolveItems.markerTrait=plan=>{
      const scope=scopeAt([]);
      const binding=(use:Use,kind:"trait"|"struct")=>{
        const item=imported(scope,use);
        if (!item || item.variant || !visible(item,scope) || item.def.kind!==kind ||
            item.def.owner.crate.sourceRoot!==root || item.def.owner.inline.length ||
            item.def.vis!=="pub" || item.def.name!==use.local || item.def.lifetimes!==1 || item.def.parameters?.length)
          throw new SyntaxError("無法解析標記型別 "+use.path.join("::"));
        return item.def;
      };
      const trait=binding(plan.trait,"trait"),context=binding(plan.context,"struct");
      const header=trait.traitHeader;
      const keys=[...plan.markers[0].flags.keys()];
      const boundName=header?.body[3];
      if (!header?.region || header.parent || header.body.join(" ")!==[
          "type",plan.associated,":",boundName,"<","'",header.region,">",";",
          ...keys.flatMap(k=>["const",k,":","bool",";"])].join(" "))
        throw new SyntaxError("標記 trait 項目不符 "+trait.name);
      const bound=implTrait(trait.owner,[boundName!]);
      if (!bound || !traitScopes(context).some(owner=>owner.namedImpls?.some(impl=>
          impl.sharedRegion && implTrait(owner,impl.trait)===bound && headerType(owner,impl.receiver)?.def===context)))
        throw new SyntaxError("找不到關聯型別的 trait 實作 "+context.name);
      const types=declaredTypes(context.owner,"pub");
      if (!types.has(context.name)) throw new SyntaxError("無法宣告關聯型別 "+context.name);
      const ty=requestTypes(context.owner,types,rustPath(context.owner,context.name));
      const path=target(trait.owner.file).replace(/\.ts$/,"."+trait.name+".trait.d.ts");
      const base=typePaths.request(resolve(file),rustPath(trait.owner,trait.name),path,()=>
        "export type bool = boolean;\nexport type "+trait.name+"<$"+header.region+", Self extends { "+
        keys.map(k=>"readonly "+k+": bool;").join(" ")+" }> = Self;\n");
      return renderMarkers(plan,base,ty);
    };
    function globMember(scope:Scope,name:string,globs:Use[]) {
      let item:Resolved|undefined;
      for (const u of globs) {
        const source=imported(scope,u);
        const found=source?.def.module && member(source,name,new Set());
        if (!found || !visible(found,scope)) continue;
        if (item && !sameBinding(item,found)) throw new BindingConflict("萬用匯入名稱衝突 "+name);
        item=found;
      }
      return item;
    }
    // Resolve method results where the parent was declared, including reexports.
    function accessor(parents:Use[],method:string) {
      const results:SymbolDef[]=[];
      for (const binding of parents) {
        const def=imported(scopeAt([]),binding)?.def,header=def?.traitHeader;
        if (!def || !header) continue;
        const body=header.body;
        for (let i=0;i<body.length;i++) {
          if (body.slice(i,i+7).join(" ")!=="fn "+method+" ( & self ) ->") continue;
          let j=i+7;
          if (body[j]==="&") j++;
          const path=[body[j++]];
          while (body[j]==="::") { j++; path.push(body[j++]); }
          const result=follow(def.owner,path);
          if (!result || !visible(result,def.owner)) return;
          if (result.def.lifetimes===1 && header.region && body.slice(j,j+4).join(" ")==="< ' "+header.region+" >") j+=4;
          else if (result.def.lifetimes) return;
          if (body[j]!==";") return;
          results.push(result.def);
        }
      }
      return results.length===1 ? results[0] : undefined;
    }
    // The tuple declaration and the consumer must reference the same
    // numeric enum provider, including fields ignored by a match arm.
    function ordinalSpec(def:SymbolDef) {
      if (!def.unitOnly || !def.enumBody || def.owner.inline.length || def.owner.crate.sourceRoot!==root ||
          def.vis!=="pub" || def.inferred || def.generated || load(def.owner.file)!==undefined) return;
      const id=rustPath(def.owner,def.name);
      const output=target(def.owner.file).replace(/\.ts$/,"."+def.name+".enum.ts");
      return enumPaths.request(resolve(file),id,output,()=>projectUnit(def,def.enumBody!,id));
    }
    // Register dependencies on behalf of every consumer, even if another
    // consumer has already requested this function's generated module.
    const dispatchTypes=new Set<SymbolDef>();
    function dispatchSpec(def:SymbolDef) {
      const fn=def.dispatch,owner=def.owner;
      if (!fn || owner.inline.length || owner.crate.sourceRoot!==root || def.inferred ||
          def.generated || def.expansion || load(owner.file)!==undefined) return;
      const imports:string[]=[],source:string[]=[];
      const types=new Map<string,SymbolDef>();
      const requested=new Set([...fn.params.map(p=>p.type),fn.result,fn.macro]);
      for (const u of owner.uses) {
        if (u.glob || u.vis || !requested.has(u.local)) continue;
        const item=imported(owner,u);
        if (!item || item.variant || !visible(item,owner)) return;
        const target=item.def;
        if (u.local===fn.macro) {
          if (target.kind!=="macro" || rustPath(target.owner,target.name)!=="rustc_span::macros::bug" ||
              target.owner.crate.sourceRoot!==root || target.inferred || target.generated) return;
        } else {
          if (fn.params.some(p=>p.type===u.local) && !target.deriveDebug) return;
          const spec=ordinalSpec(target);
          if (!spec) return;
          types.set(u.local,target);
          const alias=target.name===u.local ? "" : " as "+u.local;
          imports.push("import { "+target.name+alias+" } from "+JSON.stringify(spec)+";");
        }
        source.push("use "+u.path.join("::")+(u.path.at(-1)===u.local ? "" : " as "+u.local)+";");
        requested.delete(u.local);
      }
      if (requested.size) return;
      const {helper,code}=renderDispatch(fn,id=>types.get(id)?.variants);
      const macro=fn.macro==="bug" ? "bug" : "bug as "+fn.macro;
      imports.push('import { '+helper+', '+macro+' } from "'+compatSpecifier+'";');
      const ts=imports.join("\n")+"\n\n"+code+"\n";
      for (const type of types.values()) dispatchTypes.add(type);
      const key=rustPath(owner,fn.name);
      checkSimilarity(key,[...source,fn.source].join("\n"),ts);
      runtimeCompatUsers.add(resolve(file));
      const output=target(owner.file).replace(/\.ts$/,"."+fn.name+".fn.ts");
      return dependencyPaths.request(resolve(file),key,output,()=>ts,key.replaceAll("::","/"));
    }
    const tupleTypes=new Map<SymbolDef,string>();
    const enumMethods=new Map<SymbolDef,Map<string,string>>();
    if (aliases && managed) resolveItems.tupleDispatch=(binding,uses)=>{
      const scope=scopeAt([]),item=imported(scope,binding),def=item?.def;
      if (!item || !def?.enumBody || def.layout!=="tuple" || def.recordVariants || item.variant || tsName(def.name)!==def.name ||
          def.owner!==item.via || def.owner===scope || def.owner.inline.length || def.owner.crate.sourceRoot!==root ||
          def.vis!=="pub" || !visible(item,scope) || def.inferred || def.generated || load(def.owner.file)!==undefined) return;
      const fields=tupleFields(def.enumBody);
      if (!fields) return;
      const imports=new Map<string,string>(),branches=new Map<string,string[]>(),types:string[]=[];
      for (const [variant,paths] of fields) {
        const names:string[]=[],locals:string[]=[];
        for (const path of paths) {
          const field=follow(def.owner,path);
          if (!field || field.variant || !visible(field,def.owner)) return;
          const target=field.def;
          const ref=target.unitOnly ? undefined : compilerType(reference(target),false);
          const spec=ref?.spec ?? ordinalSpec(target);
          if (!spec || ref?.arity || ref?.lifetimes || target.name===def.name ||
              (imports.has(target.name) && imports.get(target.name)!==spec)) return;
          imports.set(target.name,spec);
          names.push(target.name);
          const use=uses.find(u=>!u.vis && !u.glob && u.path.at(-1)===target.name && imported(scope,u)?.def===target);
          locals.push(use?.local ?? "");
        }
        branches.set(variant,locals);
        types.push("["+[JSON.stringify(variant),...names].join(", ")+"]");
      }
      const id=rustPath(def.owner,def.name);
      const declaration="export type "+def.name+" =\n    "+types.join(" |\n    ")+";\n";
      const output=target(def.owner.file).replace(/\.ts$/,"."+def.name+".tuple.d.ts");
      const spec=typePaths.request(resolve(file),id+"::@tuple",output,()=>{
        checkSimilarity(id,"pub enum "+def.name+" { "+def.enumBody!.join(" ")+" }",declaration);
        return [...imports].map(([name,spec])=>"import type { "+name+" } from "+JSON.stringify(spec)+";\n").join("")+declaration;
      });
      tupleTypes.set(def,spec);
      return branches;
    };
    if (aliases && managed) resolveItems.enumAccessor=(receiver,method,result)=>{
      const scope=scopeAt([]),def=imported(scope,receiver)?.def,expected=imported(scope,result)?.def;
      const name=def?.owner.enumAccessors?.get(def.name+"::"+method);
      if (!def || !name || !expected || !tupleTypes.has(expected) || def.kind!=="enum" || tupleTypes.has(def) ||
          follow(def.owner,[name])?.def!==expected || receiver.local!==def.name) return false;
      const methods=enumMethods.get(def) ?? new Map<string,string>();
      methods.set(method,"import("+JSON.stringify(tupleTypes.get(expected))+")."+expected.name);
      enumMethods.set(def,methods);
      return true;
    };
    if (aliases && managed) resolveItems.enumClosure=(path,receiver,method,uses)=>{
      const scope=scopeAt([]),item=follow(scope,path),fn=item?.def.dispatch;
      const ty=imported(scope,receiver)?.def;
      if (!item || !fn || fn.params.length!==2 || !visible(item,scope) || item.def.name!==path.at(-1) ||
          !ty || ty.lifetimes!==1 || ty.owner.crate.sourceRoot!==root) return;
      const [input,expected,output]=[...fn.params.map(p=>p.type),fn.result].map(id=>follow(item.def.owner,[id])?.def);
      if (!input?.variants || !expected || !output) return;
      // The captured method can be implemented in a child module of the type.
      const owner=ty.owner;
      const matches=[owner,...owner.modules.map(m=>child(owner,m.name))].flatMap(mod=>
        mod?.enumResults?.filter(r=>r.method===method && follow(mod,[r.receiver])?.def===ty &&
          follow(mod,[r.result])?.def===expected) ?? []);
      if (matches.length!==1) return;
      let parameter="",captured="",result="";
      for (const u of uses) {
        if (u.vis || u.glob) continue;
        const ref=imported(scope,u);
        if (ref?.def===expected) captured=u.local;
        if (ref?.def===output) result=u.local;
        if (ref?.def.kind==="mod" && member(ref,input.name,new Set())?.def===input)
          parameter=u.local+"."+input.name;
      }
      if (!parameter || !captured || !result) return;
      const spec=dispatchSpec(item.def);
      if (spec) return {spec,parameter,captured,result,variants:[...input.variants]};
    };
    function standardVec(owner:Scope) {
      if (owner.noPrelude || owner.typePrelude || lookup(owner,"Vec",new Set())) return false;
      const vec=follow(owner,["","std","vec","Vec"])?.def;
      return vec?.kind==="struct" && standardCrate(vec.owner.crate) &&
        vec===follow(owner,["","std","prelude","rust_"+owner.crate.edition,"Vec"])?.def;
    }
    function walkFields(start:SymbolDef,fields:string[],vectorEnd=false) {
      const path:string[]=[];
      let def:SymbolDef=start;
      for (const [index,field] of fields.entries()) {
        const seen=new Set<SymbolDef>();
        for (;;) {
          if ((!def.publicNames && !def.borrowedTargetField) || def.generated || def.inferred || def.owner.crate.sourceRoot!==root || seen.has(def)) return;
          seen.add(def);
          const owner:Scope=def.owner;
          const deref=def.publicNames?.has(field) ? undefined : owner.derefs?.get(def.name);
          if (deref && !owner.uses.some(u=>u.local==="Deref" && /^(std|core)::ops::Deref$/.test(u.path.join("::")))) return;
          if (deref && vectorEnd) {
            const trait=follow(owner,["Deref"])?.def;
            if (!trait || trait.kind!=="trait" || !standardCrate(trait.owner.crate)) return;
          }
          const key=deref?.field ?? field;
          const vector=vectorEnd && index===fields.length-1 && !deref;
          if (vector && !standardVec(owner)) return;
          const borrowed=def.borrowedTargetField;
          const ty=deref?.borrowed ? (borrowed?.field===key ? [borrowed.target] : undefined)
            : vector ? def.vectors?.get(key) : def.publicNames?.get(key);
          if (!ty || (deref && (ty.length!==1 || deref.target!==ty[0]))) return;
          const item=follow(owner,ty);
          if (!item || !visible(item,owner)) return;
          path.push(key);
          def=item.def;
          if (!deref) break;
        }
      }
      return {def,path};
    }
    if (aliases && managed) resolveItems.guardedCall=binding=>{
      const scope=scopeAt([]),item=imported(scope,binding),fn=item?.def.guarded;
      if (!item || !fn || item.variant || !visible(item,scope) || item.def.generated || item.def.inferred) return;
      const owner=item.def.owner,inner=owner.names.get(fn.inner);
      if (owner.crate.sourceRoot!==root || owner.inline.length || !inner?.innerHeader ||
          !matchesInner(fn,inner.innerHeader) || !standardVec(owner)) return;
      const uses=[fn.result,fn.context,fn.input].map(id=>owner.uses.find(u=>u.local===id && u.path.at(-1)===id));
      if (uses.some(u=>!u)) return;
      const [tree,ctx,arg]=uses.map(u=>{
        const item=imported(owner,u!);
        if (item && !item.variant && visible(item,owner) && item.def.name===u!.local) return item.def;
      });
      if (!tree || !ctx || !arg || !tree.hasConstructor || tree.lifetimes || ![tree,ctx,arg].every(t=>
          t.kind==="struct" && t.vis==="pub" && t.owner.crate.sourceRoot===root && !t.owner.inline.length &&
          !t.generated && !t.inferred && t.parameters?.length===0) || ctx.lifetimes!==1 || arg.lifetimes!==1) return;
      const found=walkFields(ctx,fn.fields,true),def=found?.def;
      const enumeration=follow(owner,fn.path);
      if (!found || !def || def.inferred || def.generated || def.owner.inline.length || !stringEnum(def) ||
          rustPath(def.owner,def.name)!==fn.path.join("::") || enumeration?.def!==def || !visible(enumeration,owner)) return;
      const members=tupleMembers(def.enumBody!)!;
      if (fn.guards.some(g=>!members.some(m=>!m.path && m.name===g.variant))) return;
      const treeCode=load(tree.owner.file);
      const body=treeCode?.split("export class "+tree.name+" ")[1]?.split("\n}")[0];
      if (!treeCode || !hasExport(treeCode,tree) || !body || !/^    static new\(\) \{/m.test(body)) return;
      const treeKey=rustPath(tree.owner,tree.name),key=rustPath(owner,fn.name)+"::guarded";
      const {code,sidecar}=renderGuarded(fn,found.path,treeKey);
      const source=[...uses.map(u=>"use "+u!.path.join("::")+";"),fn.source].join("\n");
      checkSimilarity(key,source,code);
      const directory=target(owner.file).replace(/\.ts$/,"."+fn.name+".guarded");
      const ref=(t:SymbolDef)=>'import("'+requestTypes(t.owner,declaredTypes(t.owner),rustPath(t.owner,t.name))+'").'+t.name+'<R>';
      const enumKey=rustPath(def.owner,def.name);
      const spec=enumPaths.request(resolve(file),enumKey,target(def.owner.file).replace(/\.ts$/,"."+def.name+".enum.ts"),
        ()=>projectScalar(def,enumKey));
      const requests=namespaceRequests.get(resolve(file)) ?? new Set<EnumNamespace>();
      requests.add(spec);
      namespaceRequests.set(resolve(file),requests);
      register(resolve(file),treeKey,tree.owner.file);
      runtimeCompatUsers.add(resolve(file));
      const vector='readonly import("'+compatSpecifier+'").Variant<typeof import("'+spec+'").'+def.name+'>[]';
      const shape=found.path.reduceRight((ty,id)=>"{ readonly "+id+": "+ty+" }",vector);
      const declarations=[
        `export type ${ctx.name}<R> = ${ref(ctx)} & ${shape};`,
        `export type ${arg.name}<R> = ${ref(arg)};`,
        `export type Recur<R> = (ctx: ${ctx.name}<R>, arg: ${arg.name}<R>, depth: number, visited: ${arg.name}<R>[], target: boolean) => import("${treeKey}").${tree.name};`,
      ].join("\n")+"\n";
      typePaths.request(resolve(file),key,join(directory,sidecar+".d.ts"),()=>declarations);
      return {spec:dependencyPaths.request(resolve(file),key,join(directory,"index.ts"),()=>code),source,code};
    };
    if (aliases && managed) resolveItems.fieldPath=(parents,method,fields,binding)=>{
      const start=accessor(parents,method);
      if (!start) return;
      const found=walkFields(start,fields);
      if (!found) return;
      const {def,path}=found;
      if (!def.unitOnly || !def.enumBody || def.enumBody.includes("=") || def!==imported(scopeAt([]),binding)?.def) return;
      const ref=compilerType(reference(start),false);
      if (!ref || ref.arity || ref.lifetimes) return;
      const spec=ordinalSpec(def);
      if (!spec) return;
      const shape=path.reduceRight((ty,key)=>"{ readonly "+key+": "+ty+" }","import("+JSON.stringify(spec)+")."+def.name);
      return {path,name:start.name,type:"export type "+start.name+" = import("+JSON.stringify(ref.spec)+")."+start.name+" & "+shape+";"};
    };
    if (aliases && managed) resolveItems.predicate=(parents,receiver,method,args)=>{
      const owner=imported(scopeAt([]),receiver)?.def;
      if (!owner || receiver.local!==owner.name || owner.lifetimes!==1 || owner.owner.crate.sourceRoot!==root) return;
      const types=args.map(id=>accessor(parents,id));
      if (types.some(t=>!t || t.lifetimes!==1)) return;
      const defining=owner.owner;
      for (const mod of [defining,...defining.modules.map(m=>child(defining,m.name))]) {
        if (!mod) continue;
        for (const p of mod.predicates ?? []) {
          if (p.name!==method || p.args.length!==args.length || follow(mod,[p.receiver])?.def!==owner ||
              p.args.some((path,i)=>follow(mod,path)?.def!==types[i])) continue;
          return types.map(t=>{
            const ref=compilerType(reference(t!),false);
            if (!ref || ref.arity) throw new SyntaxError("無法確認參數型別 "+t!.name);
            return "import("+JSON.stringify(ref.spec)+")."+t!.name+"<$R>";
          });
        }
      }
    };
    if (aliases && managed) resolveItems.supertrait=(binding,basis)=>{
      const scope=scopeAt([]),item=imported(scope,binding);
      const def=item?.def,header=def?.traitHeader;
      if (!def || !header || def.owner===scope || !item || !visible(item,scope)) return;
      const base=imported(scope,basis)?.def;
      if (base?.associatedBody && header.parent && follow(def.owner,[header.parent])?.def===base) {
        if (item.via!==def.owner || item.name!==def.name) return;
        const ts=load(item.via.file);
        const params=(header.region ? "$"+header.region+", " : "")+"Self extends Types>";
        if (ts?.split("\n").some(line=>line==="export abstract class "+def.name+"<"+params+" {" ||
            line==="export type "+def.name+"<"+params+" = {")) return "translated";
        return;
      }
      return "accessor";
    };
    if (aliases && managed) resolveItems.integerPattern=(binding,fields)=>{
      const scope=scopeAt([]),item=imported(scope,binding),def=item?.def;
      const names=def?.integerPattern;
      if (!item || !def || !names || item.variant || !visible(item,scope) || def.vis!=="pub" ||
          def.owner.crate.sourceRoot!==root || def.owner.inline.length ||
          names.length!==fields.length || new Set(fields).size!==fields.length) return false;
      // A published class can replace a forward input. Recheck its
      // complete constructor and u128 import before destructuring it.
      const code=load(def.owner.file);
      if(code!==undefined){
        const owner=recordScope(def.owner),decl=owner.source().items.get(def.name);
        if(!decl||decl.vis!=="pub"||def.sharedName||def.expansion||def.foreign||def.external||
          def.owner.localMacros.has(def.name)||!integerConstructor(owner,decl.row.slice(decl.start),code))return false;
      }
      const exposed=publicFields(def);
      return fields.every(id=>names.includes(id) && exposed.get(id)==="bigint");
    };
    if (aliases && managed) resolveItems.fieldAction=(receiver,field,method,trait,slot,dest,flags)=>{
      const scope=scopeAt([]),item=imported(scope,receiver);
      if (!item || !visible(item,scope) || item.variant || item.def.kind!=="struct" ||
          item.def.owner.crate!==scope.crate || item.def.owner.crate.sourceRoot!==root ||
          item.def.owner.inline.length || item.def.inferred || item.def.generated) return;
      const owner=item.def.owner,member=item.def.valueFields?.get(field);
      if (!member || tsName(field)!==field || tsName(method)!==method) return;
      const value=owner.names.get(member);
      const actions=owner.builderActions?.filter(a=>a.owner===member && a.name===method);
      if (value?.kind!=="enum" || value.parameters?.length!==1 || value.lifetimes || actions?.length!==1) return;
      const action=actions[0],bound=follow(owner,[action.bound]),builder=follow(owner,[action.trait]);
      // The builder trait may be imported through a private glob. Its
      // associated equality must name the slot used by both records.
      if (!bound || !visible(bound,owner) || bound.def.plainBounds?.join(" + ")!=="Copy + fmt.Debug" ||
          !builder || !visible(builder,owner) || builder.def.kind!=="trait" ||
          builder.def!==scope.names.get(trait) || action.slot!==slot) return;
      const place=follow(owner,[action.dest]),mask=follow(owner,[action.flags]);
      if (!place || !mask || !visible(place,owner) || !visible(mask,owner) ||
          imported(scope,dest)?.def!==place.def || imported(scope,flags)?.def!==mask.def ||
          !verifiedFlags(mask.def)) return;
      const output=compilerType(reference(item.def),false),arg=compilerType(reference(place.def),false);
      if (!output || !arg || [output,arg].some(ref=>ref.arity!==1 || ref.lifetimes!==1)) return;
      const name=item.def.name+"View";
      const record=(spec:string,id:string)=>'import('+JSON.stringify(spec)+').'+id+'<R, S["'+slot+'"]>';
      const type='export type '+name+'<R, S extends Types> = '+record(output.spec,item.def.name)+' & { readonly '+
        field+': { '+method+'(bx: S, dest: '+record(arg.spec,place.def.name)+', flags: number): void } };';
      return {name,type};
    };
    if (aliases && managed) resolveItems.recordMethod=(receiver,method,argument,uses)=>{
      const scope=scopeAt([]),item=imported(scope,receiver),arg=imported(scope,argument);
      if (!item || !arg || item.variant || arg.variant || !visible(item,scope) || !visible(arg,scope)) return;
      const def=item.def,owner=def.owner;
      if (owner.crate.sourceRoot!==root || owner.inline.length || owner===scope || load(owner.file)!==undefined ||
          def.kind!=="struct" || def.vis!=="pub" || def.lifetimes || def.parameters?.length!==1 ||
          owner.noPrelude || owner.localMacros.has("assert") || lookup(owner,"assert",new Set())) return;
      const matches=owner.recordMethods?.filter(m=>m.owner===def.name && m.name===method);
      if (matches?.length!==1) return;
      const m=matches[0],bound=follow(owner,[m.bound]),ty=follow(owner,[m.type]);
      if (!bound || !visible(bound,owner) || bound.def.plainBounds?.join(" + ")!=="Copy + fmt.Debug" ||
          !ty || !visible(ty,owner) || ty.def!==arg.def || ty.def.name!==m.type ||
          m.predicates.some(id=>!borrowedPredicates(ty.def)?.methods.has(id))) return;
      const optional=genericFields(def).get(m.optional);
      if (!optional || !("parameter" in optional) || !optional.optional || optional.parameter!==def.parameters[0]) return;
      const result=owner.names.get(m.result),fields=result?.pairedRecord;
      if (!result || !fields || fields.value!==def.name || fields.arg!==m.arg ||
          fields.type!==m.type || fields.field!==m.field) return;
      const local=uses.find(u=>!u.glob && !u.vis && imported(scope,u)?.def===result);
      if (!local || !visible(imported(scope,local)!,scope) || tsName(local.local)!==local.local) return;
      const ref=compilerType(reference(ty.def),false);
      if (!ref || ref.arity || ref.lifetimes!==1) return;
      const types=declaredTypes(owner);
      if (!types.has(def.name) || !types.has(result.name)) return;
      const key=rustPath(owner,def.name)+"::"+m.name,base=target(owner.file).replace(/\.ts$/,"");
      // Scope helpers by both module and receiver. Unrelated impls can
      // define identically named methods in the same source directory.
      const directory=join(dirname(base),"@"+basename(base)+"."+def.name);
      const view="@"+m.name,ts=renderRecordMethod(m,"./"+view,compatSpecifier);
      checkSimilarity(key,"use "+rustPath(ty.def.owner,m.type)+"; "+m.source,ts);
      requestTypes(owner,types,rustPath(owner,result.name));
      const declaration=[
        'import type { '+def.name+', '+result.name+' as RecordType } from "../'+basename(base)+'.types";',
        'import type { '+m.type+' } from '+JSON.stringify(ref.spec)+';',
        'export type { '+def.name+', '+m.type+' };',
        'export type '+result.name+'<R, V> = RecordType<R, V> & { readonly '+m.field+': '+def.name+
          '<V>; readonly '+m.arg+': '+m.type+'<R> };',
      ].join("\n")+"\n";
      const spec=key.replaceAll("::","/");
      return {spec,result:local.local,method:m,emit(){
        typePaths.request(resolve(file),key+"::@types",join(directory,view+".d.ts"),()=>declaration);
        runtimeCompatUsers.add(resolve(file));
        dependencyPaths.request(resolve(file),key,join(directory,m.name+".ts"),()=>ts,spec);
      }};
    };
    if (aliases && managed) resolveItems.borrowedPredicate=(binding,method,field)=>{
      const scope=scopeAt([]),item=imported(scope,binding);
      if (!item || item.variant || !visible(item,scope) || load(item.def.owner.file)!==undefined) return false;
      const view=borrowedPredicates(item.def);
      return !!(field ? view?.fields.get(field) : view?.methods)?.has(method);
    };
    if (aliases && managed) resolveItems.genericField=(binding,field,argument,expected)=>{
      const scope=scopeAt([]),item=imported(scope,binding),def=item?.def;
      if (!item || !visible(item,scope) || item.variant || !def?.genericFields ||
          def.owner.crate.sourceRoot!==root || def.owner.inline.length || load(def.owner.file)!==undefined) return false;
      const type=genericFields(def).get(field);
      if (!type) return false;
      if ("parameter" in type) return type.optional ? expected===undefined : expected===argument;
      if (!expected || typeof expected==="string") return false;
      const ref=imported(scope,expected);
      return !!ref && !ref.variant && visible(ref,scope) && ref.def===type.definition;
    };
    if (aliases && managed) resolveItems.flags=binding=>{
      const item=imported(scopeAt([]),binding);
      return item && !item.variant && visible(item,scopeAt([])) ? verifiedFlags(item.def) : undefined;
    };
    if (aliases && managed) resolveItems.checkedConstructor=(binding,method)=>{
      const scope=scopeAt([]),item=imported(scope,binding);
      if (!item || item.variant || !visible(item,scope)) return;
      const def=item.def,owner=def.owner,ctor=owner.constructors?.get(def.name+"::"+method);
      if (!ctor || def.scalarRecord?.type!=="u64" || def.scalarRecord.field!==ctor.field ||
          owner.crate.sourceRoot!==root || load(owner.file)!==undefined || owner.typePrelude===false ||
          !["2021","2024"].includes(owner.crate.edition) || lookup(owner,"TryInto",new Set()) ||
          lookup(owner,"u64",new Set())) return;
      return ctor;
    };
    if (aliases && managed) resolveItems.hasRecordConstants=binding=>{
      const def=imported(scopeAt([]),binding)?.def;
      return !!def?.scalarRecord && def.owner.recordMembers?.has(def.name)===true &&
        def.owner.crate.sourceRoot===root && load(def.owner.file)===undefined;
    };
    if (aliases && managed) resolveItems.indexType=(name,binding,globs)=>{
      const scope=scopeAt([]);
      const def=(binding ? imported(scope,binding) : globMember(scope,name,globs))?.def;
      if (def?.kind==="struct" && def.owner.crate.sourceRoot===root &&
          !def.owner.inline.length && indexType(def.name,def.expansion))
        return def.owner.indexMembers?.get(def.name) ?? new Map();
    };
    if (aliases && managed) resolveItems.localIndex=(path,args)=>{
      const input=procInput(path,false,args);
      if (input?.kind!=="struct" || input.vis!=="pub") return;
      const scope=scopeAt([]);
      expandDeclarations(scope,new Set());
      const record=scope.names.get(input.name);
      if (!record?.expansion || record.owner!==scope || scope.inline.length || scope.file!==resolve(file) ||
          record.kind!=="struct" || record.vis!=="pub" ||
          indexInputs.get(record.expansion)!==JSON.stringify([path,args])) return;
      const index=indexType(record.name,record.expansion);
      if (!index || [...index.constants.keys()].some(id=>scope.names.get(id)?.expansion!==record.expansion)) return;
      return {name:index.name,max:index.max,constants:index.constants,associated:scope.indexMembers?.get(index.name) ?? new Map(),emit:()=>{
        const {spec}=indexProvider(file,record,index,path);
        if (publicScope(scope)) register(resolve(file),rustPath(scope,index.name),resolve(file));
        return spec;
      }};
    };
    resolveItems.implPath=(path,nested,kind)=>{
      const scope=scopeAt(nested);
      const item=follow(scope,path);
      if (!item || item.variant || !visible(item,scope))
        throw new SyntaxError("無法解析實作路徑 "+path.join("::"));
      const {def}=item;
      if (kind==="inherent" && def.owner.crate!==scope.crate)
        throw new SyntaxError("固有實作需要本 crate 型別 "+path.join("::"));
      if ((kind==="trait" ? def.kind!=="trait" : !["struct","enum","type"].includes(def.kind)) ||
          !def.parameters || def.inferred || def.generated || def.external)
        throw new SyntaxError("無法確認實作"+(kind==="trait" ? " trait " : "型別 ")+path.join("::"));
      return {arity:def.parameters.length,lifetimes:def.lifetimes ?? 0,local:def.owner===scope};
    };
    resolveItems.isSymbol=binding=>{
      const scope=scopeAt([]),item=imported(scope,binding);
      return !!item && !item.variant && visible(item,scope) && spanSymbol(item.def);
    };
    resolveItems.symbolValue=(binding,id)=>{
      const scope=scopeAt([]),mod=imported(scope,binding);
      if (!mod?.def.module || mod.def.module.crate.sourceRoot!==root || mod.def.module.crate.name!=="rustc_span") return;
      const item=member(mod,id,new Set());
      const value=item && spanConstant(item.def);
      if (value!==undefined && item && !item.variant && visible(item,scope)) {
        if (id==="__proto__") throw new SyntaxError("無效的符號成員 "+id);
        return value;
      }
      if (["rustc_span::symbol::sym","rustc_span::symbol::kw"].includes(rustPath(mod.def.module)))
        throw new SyntaxError("無法確認符號常數 "+binding.local+"::"+id);
    };
    function checkUnsignedInt(scope:Scope,scalar:Use) {
      const item=imported(scope,scalar),def=item?.def;
      if (!item || !def || !visible(item,scope) || item.variant || def.kind!=="type" ||
          def.owner.crate!==sysroot.get("core") || rustPath(def.owner,def.name)!=="core::ffi::primitives::c_uint" ||
          !scope.crate.cfg.has("target_c_int=i32") || scope.crate.cfg.has("target_c_int=i16"))
        throw new SyntaxError("無法確認無號整數來源 "+scalar.path.join("::")+(def ? " "+rustPath(def.owner,def.name) : ""));
    }
    function renderTable(scope:Scope,{scalar,module,name,tag,rows}:ConstantTable) {
      checkUnsignedInt(scope,scalar);
      const sub=child(scope,module),record=scope.names.get(name);
      if (!sub || sub.file!==scope.file || record?.kind!=="struct" || record.vis!=="crate" ||
          lookup(sub,name,new Set())?.def!==record) throw new SyntaxError("無法確認常數型別 "+name);
      const entries:string[]=[];
      for (const [id,value] of rows) {
        const binding=lookup(scope,id,new Set());
        if (!binding || binding.vis!=="crate" || binding.def.owner!==sub || binding.def.kind!=="const" ||
            binding.def.name!==id || binding.def.vis!=="crate") throw new SyntaxError("無法確認常數轉出 "+id);
        entries.push(id+" = "+tag+"("+value+")");
      }
      const local=scalar.local;
      return [
        "import type { c_uint"+(local==="c_uint" ? "" : " as "+local)+" } from "+JSON.stringify(compatSpecifier)+";",
        "export type "+name+" = "+local+" & { readonly "+name+": unique symbol };",
        "function "+tag+"(value: "+local+"): "+name+" { return value as "+name+"; }",
        "export const "+entries.join(",\n    ")+";","",
      ].join("\n");
    }
    if (aliases && managed) resolveItems.constantTable=plan=>{
      const result=renderTable(scopeAt([]),plan);
      runtimeCompatUsers.add(resolve(file));
      return result;
    };
    if (aliases && managed) resolveItems.checkedConstants=({scalar,macro,casts,literals})=>{
      const scope=scopeAt([]),local=scalar.local;
      checkUnsignedInt(scope,scalar);
      if (!resolveItems.standardPrelude?.([],["u64","i128","assert"]))
        throw new SyntaxError("無法確認整數轉型或斷言");
      function constant(name:string,type:string,raw:string) {
        const def=scope.names.get(name);
        const text=integerText(raw,type===local ? "u32" : "u64");
        if (!text || def?.kind!=="const" || def.vis!=="crate" || def.owner!==scope)
          throw new SyntaxError("無法確認整數常數 "+name);
        return text;
      }
      const rows=casts.map(({path,name,type})=>{
        const item=follow(scope,path),def=item?.def,pair=def?.tupleInteger;
        const tuple=pair && def.owner.names.get(pair.type);
        if (!item || !def || !pair || item.variant || !visible(item,scope) || !packageRoots.has(def.owner.crate.sourceRoot) ||
            !tuple?.tupleScalar || tuple.owner!==def.owner || def.owner.names.has(tuple.tupleScalar) ||
            def.owner.uses.some(u=>u.glob || u.local===tuple.tupleScalar) || !integerText(pair.literal,tuple.tupleScalar))
          throw new SyntaxError("無法確認套件整數常數 "+path.join("::"));
        // A valid source and destination literal proves the i128 equality
        // assertion for these unsigned widths, without rounding through JS.
        const value=constant(name,type,pair.literal.replace(/u(?:8|16|32|64)$/,""));
        return name+": "+type+" = "+macro+"("+value+")";
      });
      const param=local==="T" ? "$T" : "T";
      runtimeCompatUsers.add(resolve(file));
      return [
        "import type { c_uint"+(local==="c_uint" ? "" : " as "+local)+", u64 } from "+JSON.stringify(compatSpecifier)+";",
        "function "+macro+"<"+param+" extends "+local+" | u64>(value: "+param+"): "+param+" { return value; }",
        "export const "+rows.join(",\n    ")+";",
        ...literals.map(({name,type,literal})=>"export const "+name+": "+type+" = "+constant(name,type,literal)+";"),"",
      ].join("\n");
    };
    // Follow a crate-local reexport only to a complete, current table.
    // A sibling module cannot substitute a similarly named constant.
    const tableModules=new Map<string,{via:Scope;provider:Scope}>();
    const tableGlobs=new Map<string,{def:SymbolDef;local:string}>();
    function bindTable(local:string,via:Scope,provider:Scope) {
      const prior=tableModules.get(local);
      if (prior && (prior.via!==via || prior.provider!==provider))
        throw new SyntaxError("常數模組來源衝突 "+local);
      tableModules.set(local,{via,provider});
    }
    const checkedTables=new Map<Scope,ConstantTable|null>();
    function tableProvider(scope:Scope,def:SymbolDef) {
      const provider=def.kind==="const" && def.owner.inline.length===1 ? def.owner.parent :
        def.kind==="struct" && !def.owner.inline.length ? def.owner : undefined;
      if (!provider || provider.file===scope.file || provider.crate!==scope.crate || def.vis!=="crate" ||
          def.generated || def.inferred || def.foreign || def.expansion) return;
      if (!provider.uses.some(u=>u.glob && u.vis==="crate" && u.path[0]==="self")) return;
      if (!checkedTables.has(provider)) {
        const table=constantTable(configure(rustTokens(readFileSync(provider.file,"utf8")),provider.crate.cfg));
        const ts=table && load(provider.file);
        if (table && !ts) throw new SyntaxError("依賴未翻譯 "+relative(root,provider.file));
        if (table && ts && ts.replace(/^\/\/ Generated by rc2ts\.\n/,"")!==renderTable(provider,table))
          throw new SyntaxError("常數表與來源不符 "+def.name);
        checkedTables.set(provider,table ?? null);
      }
      const table=checkedTables.get(provider);
      if (table && (def.kind==="struct" ? table.name===def.name :
          table.module===def.owner.inline[0] && table.rows.has(def.name))) return provider;
    }
    if (aliases && managed) resolveItems.providerTypes=plan=>{
      const scope=scopeAt([]);
      function record(from:Scope,parts:string[],regions:number) {
        const item=follow(from,parts),def=item?.def;
        if (!item || !def || !visible(item,from) || item.variant || def.kind!=="struct" ||
            def.owner.crate.sourceRoot!==root || def.owner.inline.length || def.vis!=="pub" ||
            def.inferred || def.generated || def.foreign || def.external || def.parameters?.length!==0 ||
            (def.lifetimes ?? 0)!==regions) throw new SyntaxError("無法確認查詢型別 "+parts.join("::"));
        return def;
      }
      if ("calls" in plan) {
        const input=record(scope,plan.type.path,0),provider=input.owner;
        const called=new Set(plan.calls.map(c=>c.module));
        const children=new Map<string,Scope>();
        for (const name of plan.modules) {
          const child=follow(scope,[name])?.def.module;
          if (!child || child.parent!==scope || child.inline.length || child.crate!==scope.crate)
            throw new SyntaxError("找不到子模組 "+name);
          children.set(name,child);
        }
        const signatures=plan.calls.map(({module,method,fields})=>{
          const child=children.get(module)!,fn=follow(scope,[module,method]);
          const expected=fn?.def.mutableInput;
          if (!fn || !expected || fn.def.owner!==child || !visible(fn,scope) || fn.def.name!==method)
            throw new SyntaxError("無法確認可變參照函式 "+module+"::"+method);
          const actual=walkFields(input,fields);
          if (!actual || actual.path.length!==fields.length || record(child,expected.path,0)!==actual.def)
            throw new SyntaxError("可變參照型別不符 "+module+"::"+method);
          const header="export function "+method+"("+expected.arg+": "+expected.path.join(".")+") {";
          return {module,method,header};
        });
        // Resolve every Rust signature before requesting implementations.
        // Declaration order controls imports, call order controls mutation.
        const outputs=new Map<string,string>(),missing:string[]=[];
        for (const [name,child] of children) {
          const ts=load(child.file);
          if (ts) outputs.set(name,ts);
          else missing.push(name);
        }
        if (missing.length) throw new SyntaxError("子模組尚未翻譯 "+missing.join(", "));
        for (const {module,method,header} of signatures) {
          const ts=outputs.get(module)!;
          if (!hasRuntimeExport(ts,method) || !recordHeader(ts,header))
            throw new BindingConflict("缺少子模組函式或簽名不符 "+module+"::"+method);
        }
        const key=rustPath(provider,input.name);
        let spec=key;
        if (input.expansion) spec=requestTypes(provider,declaredTypes(provider),key);
        else {
          const source=load(provider.file);
          if (!source || !recordHeader(source,"export declare class "+input.name+" {"))
            throw new SyntaxError("缺少結構宣告 "+input.name);
          register(resolve(file),spec,provider.file);
        }
        const alias=input.name===plan.type.local ? "" : " as "+plan.type.local;
        const imports=["import type { "+input.name+alias+" } from "+JSON.stringify(spec)+";"];
        const grouped=called.size>1;
        const lines:string[]=[];
        for (const [name,child] of children) {
          const path=JSON.stringify(modulePath(dest,target(child.file)));
          lines.push(!called.has(name) ? "import "+path+";" :
            (grouped ? "export" : "import")+" * as "+name+" from "+path+";");
        }
        if (grouped) {
          const base="@"+basename(dest,".ts")+".modules";
          dependencyPaths.request(resolve(file),rustPath(scope,"@modules"),join(dirname(dest),base+".ts"),
            ()=>lines.join("\n")+"\n");
          imports.push("import { "+[...called].join(", ")+" } from "+JSON.stringify("./"+base)+";");
        } else imports.push(...lines);
        return imports.join("\n");
      }
      const {path,fields}=plan.update;
      const table=record(scope,path,0),api=table.expansion?.tokens;
      if (!api)
        throw new SyntaxError("無法確認查詢表 "+path.join("::"));
      const owner=table.owner;
      const tokenCache=new Map<Scope,string[]>();
      function body(scope:Scope) {
        if (!tokenCache.has(scope)) tokenCache.set(scope,configure(rustTokens(readFileSync(scope.file,"utf8")),scope.crate.cfg));
        return tokenCache.get(scope)!;
      }
      const source=(def:SymbolDef)=>{
        const spec=requestTypes(def.owner,declaredTypes(def.owner),rustPath(def.owner,def.name));
        return "import("+JSON.stringify(spec)+")."+def.name;
      };
      if ("predicate" in plan) {
        const {slot,kind,context,key,guard,query,method}=plan;
        const binding=(id:string)=>plan.uses.find(u=>u.local===id)!.path;
        const ctx=record(scope,binding(context),1),input=record(scope,binding(key),0);
        const receiver=providerContext(api,table.name,slot),q=localQuery(api,owner.crate.cfg,slot);
        if (!table.publicNames?.has(slot) || !receiver || !q || record(owner,[receiver],1)!==ctx ||
            !resolveItems.standardPrelude?.([],["bool"])) throw new SyntaxError("查詢提供者簽名不符 "+slot);
        const global=record(owner,[q.key],0);
        const trait=follow(owner,q.trait)?.def;
        const local=trait?.kind==="trait" && localKeyType(body(trait.owner),trait.name,q.key,q.associated);
        if (!trait || !local || record(trait.owner,[q.key],0)!==global || record(trait.owner,[local],0)!==input)
          throw new SyntaxError("查詢區域鍵不符 "+key);
        // Follow the macro used by both generated context methods to the
        // actual conversion trait, then verify the local-to-global impl.
        const result=(id:string)=>{
          const sig=inherentSignature(api,ctx.name,id);
          const call=sig && /^\( self , key : (\w+) ! \( (\w+) \) \) -> (.+)$/.exec(sig);
          if (!call || call[2]!==q.key) throw new SyntaxError("無法確認查詢參數 "+id);
          const macro=follow(owner,[call[1]])?.def;
          const rules=macro?.boundRules ?? macro?.macroRules;
          const bound=macro?.owner.crate===owner.crate && rules && expandImports(rules,[call[2]])?.join(" ");
          const match=bound && /^impl (crate(?: :: \w+)+) < (\w+) >$/.exec(bound);
          const conversion=match && follow(owner,match[1].split(" :: "))?.def;
          if (!match || match[2]!==q.key || !conversion || conversion.kind!=="trait" ||
              record(conversion.owner,[q.key],0)!==global || record(conversion.owner,[local],0)!==input ||
              !hasKeyConversion(body(conversion.owner),conversion.name,q.key,local))
            throw new SyntaxError("無法確認查詢鍵轉換 "+id);
          return call[3];
        };
        if (result(guard)!=="bool") throw new SyntaxError("查詢條件不是布林值 "+guard);
        const borrowed=/^& ' tcx (\w+(?: :: \w+)*) < ' tcx >$/.exec(result(query));
        if (!borrowed) throw new SyntaxError("查詢缺少借用結果 "+query);
        const value=record(owner,borrowed[1].split(" :: "),1);
        if (inherentSignature(body(value.owner),value.name,method)!=="( & self ) -> bool")
          throw new SyntaxError("無法確認查詢結果方法 "+method);
        const base="@"+basename(dest,".ts");
        const lines=[
          "export type bool = boolean;",
          "export type "+key+" = "+source(input)+";",
          "export type "+context+" = "+source(ctx)+" & {",
          "    "+guard+"(key: "+key+"): bool;",
          "    "+query+"(key: "+key+"): "+source(value)+" & { "+method+"(): bool };",
          "};",
          "export type "+kind+" = "+source(table)+" & {",
          "    "+slot+"?: (context: "+context+", key: "+key+") => bool;",
          "};","",
        ];
        typePaths.request(resolve(file),rustPath(scope,"@providers"),join(dirname(dest),base+".d.ts"),()=>lines.join("\n"));
        return "import type { "+[...plan.uses.map(u=>u.local),"bool"].join(", ")+" } from \"./"+base+"\";";
      }
      const imports=new Set<string>(),types=new Set<string>(),methods=new Set<string>(),slots:string[]=[];
      const namespace=path[1],kind=path[2];
      let ctx="",context:SymbolDef|undefined;
      for (const name of fields) {
        const fn=plan.functions.get(name)!;
        const binding=plan.uses.filter(u=>u.local===fn.context);
        const key=record(scope,fn.input,0);
        const receiver=providerContext(api,table.name,name);
        if (!receiver) throw new SyntaxError("無法確認查詢欄位 "+name);
        context ??= record(owner,[receiver],1);
        if (binding.length!==1 || record(scope,binding[0].path,1)!==context || record(owner,[receiver],1)!==context ||
            (ctx && ctx!==fn.context))
          throw new SyntaxError("查詢上下文不符 "+name);
        ctx=fn.context;
        const q=querySignature(api,owner.crate.cfg,name,true);
        if (!table.publicNames?.has(name) || !q || q.value!=="( )" || record(owner,[q.key],0)!==key)
          throw new SyntaxError("查詢提供者簽名不符 "+name);
        if (fn.input.length!==3 || fn.input[0]==="crate" || fn.input[0]===namespace)
          throw new SyntaxError("無法轉送查詢鍵 "+fn.input.join("::"));
        const [rootName,mod,local]=fn.input;
        imports.add(ctx);
        imports.add(rootName);
        types.add("export namespace "+rootName+" { namespace "+mod+" { type "+local+" = "+source(key)+" } }");
        slots.push(name+"?: (context: "+ctx+", key: "+fn.input.join(".")+") => void;");
        for (const {accessor,method,query} of fn.calls) {
          const result=querySignature(api,owner.crate.cfg,query,false);
          if (!result || result.value==="( )" || record(owner,[result.key],0)!==key)
            throw new SyntaxError("查詢參數不符 "+query);
          const value=record(owner,[result.value],0);
          const get=inherentSignature(body(context.owner),context.name,accessor);
          const target=get && /^\( self \) -> (\w+) < ' \w+ >$/.exec(get);
          if (!target) throw new SyntaxError("無法確認上下文方法 "+accessor);
          const handle=record(context.owner,[target[1]],1);
          const signature=inherentSignature(body(handle.owner),handle.name,method);
          const sink=signature && /^\( self , \w+ : impl Into < (\w+) > , \w+ : impl Into < Cow < ' static , str > > ,? ?\) -> \w+$/.exec(signature);
          if (!sink) throw new SyntaxError("無法確認診斷方法 "+method);
          const param=record(handle.owner,[sink[1]],0);
          const conversions=body(param.owner);
          if (!conversions.join(" ").includes("impl From < "+value.name+" > for "+param.name+" {") ||
              record(param.owner,[value.name],0)!==value) throw new SyntaxError("查詢結果無法轉換 "+method);
          methods.add(query+"(key: "+fn.input.join(".")+"): "+source(value)+";");
          methods.add(accessor+"(): { "+method+"(span: "+source(value)+", message: string): void };");
        }
      }
      if (!context || imports.has(namespace) || imports.size!==2) throw new BindingConflict("查詢匯入名稱衝突");
      imports.add(namespace);
      types.add("export type "+ctx+" = "+source(context)+" & { "+[...methods].join(" ")+" };");
      types.add("export namespace "+namespace+" { type "+kind+" = "+source(table)+" & { "+slots.join(" ")+" } }");
      const base="@"+basename(dest,".ts");
      typePaths.request(resolve(file),rustPath(scope,"@providers"),join(dirname(dest),base+".d.ts"),()=>[...types].join("\n")+"\n");
      return "import type { "+[...imports].join(", ")+" } from \"./"+base+"\";";
    };
    if (aliases && managed) resolveItems.crateFields=modules=>{
      const name="@"+basename(dest,".ts");
      const body=[...modules].map(([id,spec])=>"export type * as "+id+" from "+JSON.stringify(spec)+";");
      typePaths.request(resolve(file),rustPath(scopeAt([]),"@fields"),join(dirname(dest),name+".d.ts"),()=>body.join("\n")+"\n");
      return "./"+name;
    };
    // Check source and output together. Reuse the same layout for every
    // literal and associated constant from this module within one translation.
    const recordModules=new Map<Scope,ReturnType<typeof cRecords>>();
    function recordModuleFor(def:SymbolDef) {
      const dep=def.owner;
      if (!managed || !aliases || !["struct","enum"].includes(def.kind) || dep.crate.sourceRoot!==root || dep.inline.length) return;
      if (recordModules.has(dep)) return recordModules.get(dep);
      const ts=load(dep.file);
      if (!ts || !existsSync(dep.file)) return;
      const source=readFileSync(dep.file,"utf8");
      const records=source.includes("repr") ? cRecords(configure(rustTokens(source,true),dep.crate.cfg),compatSpecifier) : undefined;
      if (records && records.ts!==ts) throw new SyntaxError("結構模組與來源不符 "+def.name);
      recordModules.set(dep,records);
      return records;
    }
    function recordMember(def:SymbolDef,member:string) {
      const records=recordModuleFor(def);
      if (!records) return false;
      const valid=def.kind==="enum" ? def.variants?.includes(member) : records.constants.get(def.name)?.has(member);
      if (!valid) throw new SyntaxError("未匯出結構常數或列舉成員 "+def.name+"::"+member);
      return true;
    }
    function recordFactories(impl:Scope) {
      const plan=impl.factoryImpl;
      if (!plan || impl.inline.length) return;
      const receiver=imported(impl,plan.binding);
      if (!receiver || receiver.variant || !visible(receiver,impl)) return;
      const def=receiver.def;
      if (!def.initializerBody || def.owner.crate!==impl.crate || def.owner.file===impl.file ||
          def.owner.inline.length || tsName(def.name)!==def.name) return;
      const generated=renderFactories(plan,def.initializerBody,compatSpecifier);
      if (!generated) return;
      for (const type of generated.fields.values())
        if (def.owner.names.has(type) || def.owner.uses.some(u=>u.glob || u.local===type) ||
            plan.binding.local===type) return;
      for (const name of generated.methods)
        if (inherentFunction(impl,receiver,name)?.def.owner!==impl) return;
      const path=modulePath(target(def.owner.file),target(impl.file));
      return {...generated,def,forward:'export * as '+def.name+' from '+JSON.stringify(path)+';'};
    }
    // One module supplies the namespace. Forward sibling functions there
    // without adding runtime assignments or changing the Rust call sites.
    function factoryGroup(def:SymbolDef) {
      const members=new Map<Scope,NonNullable<ReturnType<typeof recordFactories>>>();
      for (const impl of implIndex(def.owner.crate).factories) {
        const plan=recordFactories(impl);
        if (plan?.def===def) members.set(impl,plan);
      }
      const first=Array.from(members.keys()).sort((a,b)=>a.file<b.file ? -1 : a.file>b.file ? 1 : 0)[0];
      if (!first) return;
      const primary=members.get(first)!;
      for (const [impl,plan] of members) {
        if (impl===first) continue;
        const path=modulePath(target(first.file),target(impl.file));
        primary.code+='export { '+[...plan.methods].join(", ")+' } from '+JSON.stringify(path)+';\n';
      }
      return {primary,members};
    }
    function checkedFactories(def:SymbolDef,emitting?:Scope) {
      const group=factoryGroup(def);
      if (!group) return;
      if (emitting && group.members.get(emitting)!==group.primary) return group;
      for (const [impl,plan] of group.members) {
        if (impl===emitting) continue;
        const code=load(impl.file);
        if (code!==plan.code && code!=="// "+marker+"\n"+plan.code)
          throw new BindingConflict("關聯函式模組尚未翻譯或與來源不符 "+def.name);
      }
      return group;
    }
    if (managed && aliases && !dynamic) {
      resolveItems.recordImpl=tokens=>{
        const parsed=factoryModule(tokens.filter(t=>!t.startsWith("//") && !t.startsWith("/*")));
        if (!parsed) return;
        const scope=scopeAt([]);
        if (scope.factoryImpl?.source!==parsed.source) return;
        const plan=recordFactories(scope);
        if (plan) return checkedFactories(plan.def,scope)?.members.get(scope)?.code;
      };
      resolveItems.recordNamespace=(name,fields)=>{
        const scope=scopeAt([]),def=scope.names.get(name);
        if (!def?.initializerBody || scope.inline.length || scope.crate.sourceRoot!==root) return;
        const plan=checkedFactories(def)?.primary;
        if (!plan) return;
        if (fields.size!==plan.fields.size || [...fields].some(([id,ty])=>plan.fields.get(id)!==ty))
          throw new SyntaxError("關聯函式的結構宣告不符 "+name);
        return plan.forward;
      };
    }
    function staticCall(scope:Scope,item:Resolved,name:string) {
      const {def}=item;
      if (def.kind!=="struct" || def.owner.crate.sourceRoot!==root) return;
      const fn=inherentFunction(scope,item,name);
      if (!fn) return;
      const via=load(item.via.file);
      if (via===undefined) throw new SyntaxError("依賴未翻譯 "+relative(root,item.via.file));
      const ts=verifiedProvider(item,via,item.name,true);
      if (!def.owner.inline.length && hasRuntimeExport(ts,def.name)) {
        if (hasStaticMethod(ts,def.name,name,fn.arity)) return fn;
        const group=checkedFactories(def);
        if (group?.members.get(fn.def.owner)?.methods.has(name) && recordHeader(ts,group.primary.forward)) return fn;
      }
      throw new SyntaxError("缺少靜態方法 "+def.name+"::"+name);
    }
    function recordExport(dep:RecordScope,name:string,header:string,testClass=false,templates?:"quote"){
      if(!dep.local||dep.file===file)return false;
      const emitted=recordScope(locate(dep.file));
      if(dep!==emitted){
        const a=testProviderTokens(dep),b=testProviderTokens(emitted);
        if(a.length!==b.length||a.some((t,i)=>t!==b[i]))return false;
      }
      const ts=load(dep.file);
      return !!ts&&hasRuntimeExport(ts,name)&&recordHeader(templates==="quote"?syntaxHeader(ts):ts,header,testClass);
    }
    if(aliases&&managed&&!dynamic&&!aliasScope)resolveItems.recordIndex=()=>({
      scope:recordScope(scopeAt([])),env:macroEnv,load:dep=>load(dep.file),
      verifyTypeExport(dep,name){
        const owner=originals.get(dep);
        if(!owner||owner.inline.length||!dep.local||dep.file===file)return false;
        const code=load(dep.file),def=owner.names.get(name);
        if(!code||!def||def.owner!==owner||!def.vis)return false;
        return ["class","type","enum","interface"].some(kind=>
          [" ","<"].some(after=>recordHeader(code,"export "+kind+" "+name+after)));
      },
      verifyValueExport(path,binding){
        const scope=scopeAt([]);
        const item=receiverType(scope,path.map(identifierName));
        const kind=binding.kind==="fn"?"函式":"型別";
        if(!item||!visible(item,scope)||item.variant||item.def.kind!==binding.kind||
           item.def.name!==binding.name||item.def.owner!==originals.get(binding.owner))
          throw new BindingConflict("無法確認"+kind+"來源 "+path.join("::"));
        if(item.via!==item.def.owner){
          const code=load(item.via.file);
          if(!code)throw new BindingConflict("無法確認"+kind+"轉送 "+path.join("::"));
          verifiedProvider(item,code,path.join("::"),true);
        }
      },
      stringField(binding,key){
        const owner=originals.get(binding.owner),def=owner?.names.get(binding.name);
        const alias=def?.stringFields?.get(key);
        return !!owner&&!!def&&!!alias&&def.owner===owner&&owner.crate.sourceRoot===root&&
          def.kind==="struct"&&binding.kind==="struct"&&staticCow(owner,[alias])&&
          load(owner.file,"type-only")===undefined;
      },
      verifyTypeParameters(binding,parameters){
        const {owner,name}=binding;
        if(!parameters.length||!owner.local||owner.file===file)return;
        const provider=load(owner.file,"type-only");
        // Only project absent inputs. A concrete generic provider cannot
        // lose type or lifetime parameters on the alternate body path.
        if(provider===undefined)return;
        const head=name+"<"+parameters.join(", ")+"> ";
        if(!recordHeader(provider,"export interface "+head+"{")&&
          !recordHeader(provider,"export abstract class "+head+"{")&&
          !recordHeader(provider,"export type "+head+"=")&&
          !recordHeader(provider,"export class "+head+"{")&&
          !((recordHeader(provider,"export class "+head+"implements ")||
             recordHeader(provider,"export class "+head+"extends "))&&hasRuntimeExport(provider,name)))
          throw SyntaxError("無法確認泛型提供端 "+name);
      },
      get sourcePath(){return within(root,file)?relative(root,file).split(sep).join("/"):undefined;},
      recordExport,
      testExport:(dep,name,header,templates)=>scopeAt([]).crate.cfg.has("test")&&recordExport(dep,name,header,header==="export class "+name+" {",templates),
      // Runtime code in a project may be imported through independent TS
      // configurations. Keep those imports relative when src/ is adjacent.
      // Standalone output uses its own managed alias for that dependency.
      runtimePath:(dep,name)=>resolve(out,"../src")===resolve(import.meta.dir)
        ? modulePath(target(dep.file),join(import.meta.dir,name)) : "@rc2ts/"+name,
      relative:(dep,key,directory)=>{
        if(directory){
          const path=modulePath(dest,join(dirname(target(dep.file)),"index.ts"));
          return path==="./index"?".":path.replace(/\/index$/,"");
        }
        return modulePath(dest,key?target(dep.file).replace(/\.ts$/,"."+key+".ts"):target(dep.file));
      },
      includedModule(path){
        const input=resolve(dirname(file),path);
        if(!within(root,input)||input===resolve(file)||!input.endsWith(".rs")||!statSync(input).isFile())return;
        const scope=recordScope(locate(input));
        if(!scope.local||scope.file!==input||scope.id===recordScope(scopeAt([])).id)return;
        let source:string;
        const bytes=readFileSync(input);
        try{source=new TextDecoder("utf-8",{fatal:true}).decode(bytes);}
        catch(e){
          if(e instanceof TypeError)throw SyntaxError("invalid UTF-8 in included Rust source");
          throw e;
        }
        return {scope,source,spec:modulePath(dest,target(input))};
      },
      includeText(path){
        const input=resolve(dirname(file),path);
        if(!within(root,input)||!statSync(input).isFile())throw SyntaxError("無法讀取 include_str! "+path);
        const name=relative(root,input),output=join(out,name+".data.ts");
        dependencyPaths.request(resolve(file),"text:"+name.split(sep).join("/"),output,()=>{
          const bytes=readFileSync(input);
          let text;
          // Rust decodes the original bytes as &str, including a leading BOM.
          try{text=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(bytes);}
          catch{throw SyntaxError("include_str! 需要 UTF-8 文字 "+path);}
          return "export default "+JSON.stringify(text)+";\n";
        });
        return modulePath(dest,output).split(sep).join("/");
      },
      provide(dep,key,ts,spec,directory,shared){
        const id=dep.id+"::@"+key;
        const path=directory?join(dirname(target(dep.file)),"index.ts"):target(dep.file).replace(/\.ts$/,"."+key+".ts");
        return dependencyPaths.request(resolve(file),id,path,
          ts,spec??id.replaceAll("::","/"),shared&&{...shared,file:dep.file,from:modulePath(path,target(dep.file))});
      },
      link(dep,spec=dep.id.replaceAll("::","/")){
        register(resolve(file),spec,dep.file);
        return spec;
      },
      contractType(b,content,opaque){
        if(!b.owner.local||!["trait","struct","type","enum"].includes(b.kind))
          throw SyntaxError("unverified input "+b.name);
        const spec=b.owner.id+"::"+b.name+"::@input";
        const output=target(b.owner.file).replace(/\.ts$/,"."+b.name+".input.d.ts");
        return typePaths.input(resolve(file),spec,output,content,opaque);
      },
      contractExport(path,b,namespace:boolean|"module"=false){
        const main=scopeAt([]);
        const item=follow(main,path);
        if(!item||item.variant||!visible(item,main)||item.def.owner!==originals.get(b.owner)||
           item.def.name!==b.name||item.def.kind!==b.kind||item.via.crate.sourceRoot!==root||
           item.vis!=="pub"||path.length<2||path.at(-1)!==b.name)
          throw SyntaxError("unverified public input path "+path.join("::"));
        const module=rustPath(item.via).replaceAll("::","/");
        if(module!==path.slice(0,-1).join("/"))throw SyntaxError("noncanonical input path "+module);
        const source="type:"+b.owner.id+"::"+b.name+"::@input";
        externalTypes.request(resolve(file),{module,pkg:"compiler",source,name:b.name,local:b.name});
        if(namespace==="module"){
          const name=path.at(-2)!;
          externalTypes.request(resolve(file),{module:path.slice(0,-2).join("/"),pkg:"compiler",source:module,name,local:name,namespace:true});
        }else if(namespace)
          externalTypes.request(resolve(file),{module,pkg:"compiler",source:module,name:"self",local:"self",namespace:true});
        return module;
      },
      inputs(dep,content){
        if(!dep.local)throw SyntaxError("external record module");
        if(content.includes('import("'+collectionsSpecifier+'")'))inputCollectionUsers.add(resolve(file));
        if(content.includes(' from "'+compatSpecifier+'"'))runtimeCompatUsers.add(resolve(file));
        const base="@"+basename(dep.file,".rs");
        typePaths.request(resolve(file),dep.id+"::@inputs",join(dirname(target(dep.file)),base+".d.ts"),content);
        return "./"+base;
      },
      indexImport(b){
        const owner=originals.get(b.owner),record=owner?.names.get(b.name);
        const index=record&&indexType(record.name,record.expansion);
        if(!aliases||!managed||!owner||owner.inline.length||owner.crate.sourceRoot!==root||
           !record||record.owner!==owner||record.vis!=="pub"||record.kind!=="struct"||!index||
           !b.indexType||b.indexMax!==index.max||
           [...index.constants.keys()].some(id=>owner.names.get(id)?.expansion!==record.expansion))
          throw SyntaxError("unverified index provider "+b.name);
        return indexProvider(file,record,index,"named").spec;
      },
      typeImport(from,path,group=false,macroValue=false){
        const scope=originals.get(from)!;
        const item=follow(scope,path);
        if(!item||item.variant||!visible(item,scope))throw SyntaxError("unresolved type "+path.join("::"));
        const {def}=item,owner=def.owner;
        if(owner.crate.sourceRoot!==root||owner.inline.length||def.generated||def.inferred)
          throw SyntaxError("unsupported type import "+path.join("::"));
        const id=rustPath(owner,def.name);
        if(def.kind==="trait"&&def.vis==="pub"&&item.vis==="pub")return accessorTrait(def);
        if(def.kind==="type"&&def.vis==="pub"&&item.vis==="pub"&&item.via===owner&&
           def.parameters?.length&&!def.lifetimes&&publicScope(owner)){
          const code=load(owner.file,owner.file===file?"type-only":undefined);
          if(code!==undefined){
            // A generic alias and a same-named static factory can coexist.
            // Check the TS type declaration itself. Ignore template bodies
            // following it, but never match an export inside a transcriber.
            const header="export type "+def.name+"<"+def.parameters.join(", ")+"> = ";
            const at=code.indexOf(header),end=code.indexOf(";",at);
            if(at>=0&&end>at&&recordHeader(code.slice(0,end+1),header)){
              register(resolve(file),id,owner.file);
              const module="types/"+rustPath(owner).replaceAll("::","/");
              externalTypes.request(resolve(file),{module,pkg:"compiler",source:id,name:def.name,local:item.name});
              return module;
            }
          }
        }
        if(macroValue&&!group&&def.kind==="enum"&&!def.unitOnly&&def.expandedEnum&&def.expandedDeclaration&&
          def.configuredExpansion&&def.vis==="pub"&&!def.expansion&&!def.sharedName&&!def.external&&
          owner!==scope&&owner.names.get(def.name)===def&&load(owner.file)===undefined&&
          def.expandedPartialEq&&def.expandedDeclaration.attrs.every(a=>a[0]==="derive"||metadataAttribute(a))&&
          typedMacro(def))return provideEnum(def,id,def.expandedEnum,undefined);
        if(macroValue)throw SyntaxError("unverified mixed enum value "+id);
        if(def.kind==="enum"&&!def.unitOnly&&def.vis==="pub"&&item.vis==="pub"&&item.via.crate.sourceRoot===root){
          const local=recordScope(owner),b=local.find([def.name]);
          const header=b?.owner===local&&b.name===def.name&&recursiveChoiceHeader(b);
          if(header&&load(owner.file)!==undefined){
            if(!recordExport(local,def.name,header))throw SyntaxError("unverified variant provider "+id);
            register(resolve(file),id,owner.file);
            if(!group)return id;
            const module="types/"+rustPath(item.via).replaceAll("::","/");
            externalTypes.request(resolve(file),{module,pkg:"compiler",source:id,name:def.name,local:item.name});
            return module;
          }
        }
        if(def.kind==="enum"&&def.unitOnly){
          // Once a complete module is available, the type and all its
          // consumers must share its actual enum. Check the declaration,
          // including order and explicit discriminants, before linking it.
          const full=load(owner.file);
          let spec:string|undefined;
          if(full!==undefined){
            if(!projectableUnit(def)||!hasRuntimeExport(full,def.name)||
               !matchesNumericEnum(full,numericEnum(def.name,def.enumBody!,id,def.deriveDefault).ts))
              throw SyntaxError("unexpected numeric enum provider "+id);
            spec=id;
            register(resolve(file),spec,owner.file);
          }else if(def.expandedEnum&&def.expandedDeclaration&&def.configuredExpansion&&def.vis==="pub"&&
              def.expandedDeclaration.attrs.some(a=>a[0]==="derive")&&
              def.expandedDeclaration.attrs.every(a=>a[0]==="derive"||metadataAttribute(a))&&
              !def.expansion&&!def.sharedName&&!def.external&&owner!==scope&&owner.names.get(def.name)===def){
            spec=provideEnum(def,id,def.expandedEnum,undefined);
          }else if(!group&&def.vis!=="pub"&&item.vis!=="pub"&&ordinaryUnit(def)&&
              owner!==scope&&owner.crate===scope.crate&&owner.names.get(def.name)===def&&
              visible({via:owner,vis:def.vis},scope)&&visible({via:owner,vis:def.vis},scopeAt([]))){
            // A private ordinal is usable in its own visibility subtree.
            // Do not turn this edge into a publicly forwarded enum group.
            const d=recordScope(owner).source().items.get(def.name);
            if(!d||d.vis!==def.vis||d.attrs.some(a=>a[0]!=="derive"&&!metadataAttribute(a))||
               d.row[d.start]!=="enum"||d.row[d.start+1]!==def.name||
               d.row[d.start+2]!=="{"||groupEnd(d.row,d.start+2)!==d.row.length)
              throw SyntaxError("unverified restricted enum "+id);
            const output=target(owner.file).replace(/\.ts$/,"."+def.name+".enum.ts");
            spec=enumPaths.request(resolve(file),id,output,()=>
              numericEnum(def.name,d.row.slice(d.start+3,-1),id,def.deriveDefault,def.vis).ts);
          }else spec=ordinalSpec(def);
          if(spec&&group&&item.vis==="pub"&&item.via.crate.sourceRoot===root){
            const module="types/"+rustPath(item.via).replaceAll("::","/");
            externalTypes.request(resolve(file),{module,pkg:"compiler",source:spec,name:def.name,local:item.name});
            return module;
          }
          if(spec)return spec;
        }
        if(def.kind==="struct"&&def.vis==="crate"&&owner.crate===scope.crate){
          const types=declaredTypes(owner,"crate");
          if(types.has(def.name)){
            const output=target(owner.file).replace(/\.ts$/,".crate.types.d.ts");
            return typePaths.request(resolve(file),id,output,()=>
              opaqueDeclarations(rustPath(owner),types,undefined,undefined,
                name=>owner.names.get(name)?.lifetimes??0),id);
          }
        }
        if(def.kind==="struct"&&def.vis==="pub"&&item.vis==="pub"&&item.via.crate.sourceRoot===root){
          const full=load(owner.file,owner.file===file?"type-only":undefined);
          const header=full!==undefined&&def.lifetimes===1&&!def.parameters?.length&&!def.expansion&&
            !def.sharedName&&!def.external&&!def.foreign&&layoutInterface(recordScope(owner),def.name);
          if(full!==undefined&&(verifiedRecordClass(def,full)||header&&recordHeader(full,header))){
            const module="types/"+rustPath(item.via).replaceAll("::","/");
            register(resolve(file),id,owner.file);
            externalTypes.request(resolve(file),{module,pkg:"compiler",source:id,name:def.name,local:item.name});
            return module;
          }
        }
        const forward=compilerType(item,true);
        if(!forward)throw SyntaxError("cannot project type "+id);
        return forward.spec;
      }
    });
    resolveItems.recordLiteral=(path,nested,uses,frames)=>{
      const scope=scopeAt(nested);
      const item=imported(scope,{path,local:path.at(-1)!,vis:"",glob:false},[...frames,uses]);
      if (!item || item.variant || !visible(item,scope)) return;
      return recordModuleFor(item.def)?.layouts.get(item.def.name);
    };
    // Share the same associated types as consumers of this alias. Verify
    // that an excerpt hasn't rebound either name in the indexed definition.
    if (aliases && managed) resolveItems.appliedAlias=(name,source,uses)=>{
      const scope=scopeAt([]),def=scope.names.get(name),a=def?.applied;
      if (!def || !a || a.source!==source) return;
      for (const id of [a.module,a.context]) {
        const binding=uses.find(u=>!u.glob && u.local===id);
        const found=binding && imported(scope,binding),expected=follow(scope,[id]);
        if (!found || !expected || !sameBinding(found,expected)) return;
      }
      return appliedType(def);
    };
    // A path in a signature or expression may name a module without a
    // separate use. Feed any missing binding through the same import pass.
    resolveItems.qualified=(path,nested,type,frames,explicitUse,recordField,regionAlias)=>{
      const first=path[0];
      const absolute=first==="";
      const anchored=["crate","self","super"].includes(first);
      const crate=owner(resolve(file));
      if (!type && !absolute && !anchored && !crate) return;
      const scope=scopeAt(nested);
      let count=absolute ? 2 : 1;
      if (anchored && first!=="crate") while (path[count]==="super") count++;
      const prefix=path.slice(0,count);
      const use:Use={path:prefix,local:prefix.at(-1)!,vis:"",glob:false};
      const inBlock=blockBinding(scope,use,frames,new Map(),true);
      // A translated excerpt can rename a module or introduce a use absent
      // from the indexed file. A nearer block binding still wins.
      const explicit=!inBlock && !absolute && !anchored && explicitUse
        ? imported(scope,explicitUse,[],new Map(),true) : undefined;
      const moduleBinding=explicit?.def.module ? explicit : undefined;
      // Projection is legal only for a private binding. Prefer the visibility
      // of the actual use over an indexed binding with the same local name.
      const privateModule=explicitUse ? !!moduleBinding && !explicitUse.vis :
        scope.uses.some(u=>!u.vis && !u.glob && u.local===first);
      const local=!absolute && !anchored && (inBlock || moduleBinding || scope.modules.some(m=>m.name===first) ||
        scope.uses.some(u=>u.local===first) || (scope.uses.some(u=>u.glob) && !!lookup(scope,first,new Set())));
      // Ordinary paths in a 2015 module can reference local imports, even
      // though a use declaration itself defaults to the crate root.
      const origin=inBlock ?? moduleBinding ?? follow(scope,local ? ["self",first] : prefix,undefined,false,true);
      // An alias can qualify a constructor in an expression. It does not
      // introduce a module for use declarations or glob imports.
      function appliedVariant(item:Resolved,name:string) {
        const a=item.def.applied;
        if (!a || item.variant || !visible(item,scope)) return false;
        const en=follow(item.def.owner,[a.module,a.name]);
        if (en?.def.kind!=="enum" || !genericShape(en.def)) return false;
        if (!en.def.variants?.includes(name)) throw new SyntaxError("無法解析列舉別名變體 "+path.join("::"));
        return true;
      }
      if (!type && !nested.length && !inBlock && managed && aliases && explicitUse && path.length===2) {
        const item=imported(scope,explicitUse);
        const fn=item && visible(item,scope) && staticCall(scope,item,path[1]);
        if (fn) return {name:tsName(first)+"."+path[1],staticArity:fn.arity};
        if (item && !item.variant && item.def.layout==="tuple" && visible(item,scope) &&
            item.def.owner.file!==scope.file && !item.def.expansion && !item.def.foreign && !item.def.generated) {
          const arity=item.def.variantArity?.get(path[1]);
          if(arity!==undefined)return {name:tsName(first)+"."+path[1],staticArity:arity};
        }
        if (item && visible(item,scope) && recordMember(item.def,path[1]))
          return {name:tsName(first)+"."+path[1]};
        if (item && appliedVariant(item,path[1])) {
          appliedValues.set(first,item.def);
          return {name:tsName(first)+"."+path[1],generic:true};
        }
      }
      // Resolve fully qualified standard paths through the same definition
      // check as a use. An imported alias already has its own local binding.
      if (!nested.length && !inBlock && !anchored) {
        const base=path.slice(0,path.length-(type ? 0 : 1));
        const candidate=base.length===count ? origin :
          (base.length===count+3 && base[count]==="sync" && base[count+1]==="atomic"
            ? follow(scope,base) : undefined);
        const atomic=candidate && atomicBinding(candidate);
        if (atomic) {
          const member=path.at(-1)!;
          if (atomic.startsWith("Ordering.") || (!type && !(atomic==="Ordering" ? atomicOrders : ["new","from"]).includes(member)))
            throw new SyntaxError("未支援的原子項目 "+path.join("::"));
          if (base.length===count) return {name:tsName(first)+"."+member};
          const alias="$"+atomic;
          return {name:alias+(type ? "" : "."+member),binding:{...use,path:base,local:alias}};
        }
      }
      if (origin?.def.kind==="enum" && (origin.def.expandedEnum || packageRoots.has(origin.def.owner.crate.sourceRoot) ||
          (aliases && managed && projectable(origin.def) && origin.def.owner.file!==scope.file &&
           load(origin.def.owner.file)===undefined)) &&
          (origin.variant || path.length!==count+1 || !origin.def.variants?.includes(path[count]))) {
        throw new SyntaxError("外部列舉尚未實作 "+path.join("::"));
      }
      if (!origin?.def.module) {
        if (type || anchored || absolute) throw new SyntaxError("無法解析模組 "+prefix.join("::"));
        return;
      }
      let item:Resolved=origin;
      let staticArity:number|undefined;
      let dep=origin.def.module;
      const typeParents:{scope:Scope;local:string}[]=[];
      for (let i=count;i<path.length;i++) {
        if (!type && local && !nested.length && !inBlock && managed && aliases && i===path.length-1 &&
            appliedVariant(item,path[i])) {
          item={...item,variant:path[i],name:item.name+"."+path[i]};
          break;
        }
        if (!type && i===path.length-1) {
          const fn=staticCall(scope,item,path[i]);
          if (fn) { staticArity=fn.arity; break; }
          if (item.def.kind==="struct" && item.def.hasConstructor && path[i]==="new") break;
        }
        if (!type && i===path.length-1 && item.def.kind==="struct" && item.def.owner===dep && recordMember(item.def,path[i])) break;
        let found=member(item,path[i],new Set(),i+1<path.length);
        if (found && !type && i+1===path.length) found=valueVariant(found,scope);
        if (!found) throw new SyntaxError("無法解析路徑 "+path.join("::"));
        if (!visible(found,scope)) throw new SyntaxError("項目不可見 "+path.join("::"));
        if (type && local && item.def.module && found.def.module)
          typeParents.push({scope:item.def.module,local:path[i]});
        item=found;
        // The crate root need not export its private children. A sibling
        // can still reach their public items after Rust visibility checks.
        if (item.def.module && ((anchored && dep.file!==scope.file) ||
            (!type && !local && !nested.length && packageRoots.has(dep.crate.sourceRoot) &&
             item.def.module.crate===dep.crate))) {
          dep=item.def.module;
          count=i+1;
        }
      }
      if (!type && dep!==scope && item.via===dep) checkForwardedFunction(item);
      // A value binding may shadow the JS spelling of the module even
      // though Rust still accepts a qualified path in the type namespace.
      if (!type && local && !inBlock && path.length===2 && item.def.kind==="const" &&
          item.def.owner===dep && item.via===dep && !item.variant) {
        for (const frame of frames) {
          const alias=blockNamespaces.get(frame)?.get(dep);
          if (alias) {
            const ts=load(dep.file);
            if (!ts || !hasRuntimeExport(ts,item.name)) throw new SyntaxError("常數尚未匯出 "+item.name);
            return {name:alias+"."+item.name,stringValue:validString(item.def)};
          }
        }
      }
      const compatCall=!type && !nested.length && !inBlock && !anchored && path.length===count+1 &&
        dep===origin.def.module && item.def.kind==="fn" && !item.def.foreign && !item.def.generated &&
        !item.def.inferred && item.def.owner.crate===dep.crate &&
        compatFunctions.has(compatPath(origin.def)+"::"+path[count]);
      const standardValue=!type && standardCrate(dep.crate) && standardCrate(item.def.owner.crate) && item.def.unitOnly;
      if (!compatCall && (packageRoots.has(dep.crate.sourceRoot) || (type && standardCrate(dep.crate)) || standardValue)) {
        const def=item.def;
        if (!local && !nested.length && !anchored && aliases && managed &&
            (standardValue || (packageRoots.has(dep.crate.sourceRoot) && def.owner.crate===dep.crate)) &&
            def.unitOnly && def.enumBody && def.kind==="enum" && (!type || !item.variant)) {
          const enumPath=path.slice(0,path.length-(item.variant ? 1 : 0));
          const namespace=enumPath.slice(0,-1).filter(Boolean).map(tsName).join("__");
          if (!namespace || enumPath.at(-1)!==item.name.split(".")[0])
            throw new SyntaxError("無法綁定套件列舉 "+path.join("::"));
          const name=namespace+"."+enumPath.at(-1);
          qualifiedUnits.set(name,def);
          return {name:name+(item.variant ? "."+item.variant : ""),
            binding:{...use,path:enumPath,local:namespace,enumNamespace:true}};
        }
        if (type && local && !inBlock && !nested.length && path.length===2 &&
            (privateModule || (!explicitUse && scope.uses.some(u=>!u.vis && u.glob)))) {
          const ref=packageType(item);
          if (ref) {
            const prior=packageModules.get(first);
            if (prior && (prior.source!==dep || prior.spec!==ref.spec))
              throw new SyntaxError("套件型別命名空間衝突 "+first);
            packageModules.set(first,{source:dep,spec:ref.spec});
            return {name:moduleName(scope,first)+"."+item.name,packageType:{...ref}};
          }
        }
        if (type && !local && !nested.length && !anchored && !absolute) {
          const ref=packageType(item);
          if (ref) {
            // Preserve a canonical sysroot namespace with one type-only
            // re-export per module. The original definition and public
            // path have already been checked by packageType.
            if (dep.crate===sysroot.get(first) && dep.crate===item.via.crate && path.at(-1)===item.name &&
                path.slice(0,-1).join("::")===rustPath(item.via) && path.every(id=>/^[A-Za-z_]\w*$/.test(id) && tsName(id)===id)) {
              // An inline import in a type alias can use the leaf module
              // directly. Only publish the parent chain for a named root.
              const qualified={member:item.name,root(){
                const pkg="sysroot-"+first;
                let spec=ref.spec;
                for (let i=path.length-2;i>0;i--) {
                  const module=[pkg,...path.slice(1,i)].join("/"),name=path[i];
                  externalTypes.request(resolve(file),{module,pkg,source:spec,name,local:name,namespace:true});
                  spec=module;
                }
                return spec;
              }};
              return {name:path.join("."),packageType:{...ref,namespace:first,qualified}};
            }
            const namespace=path.slice(0,-1).map(tsName).join("__");
            return {name:namespace+"."+item.name,packageType:{...ref,namespace}};
          }
        }
        if (type || path.length!==count+1 || def.owner!==dep || !def.integer || def.expansion ||
            def.inferred || def.generated || def.foreign || def.external)
          throw new SyntaxError("外部模組成員尚未實作 "+path.join("::"));
        if (!local && count>prefix.length) qualifiedConstants.add(dep);
        const requested=constants.get(dep) ?? new Map<string,IntegerLiteral>();
        requested.set(path[count],def.integer);
        constants.set(dep,requested);
      }
      if (type && (item.variant || !["struct","enum","type"].includes(item.def.kind))) {
        throw new SyntaxError("路徑不是型別 "+path.join("::"));
      }
      // Crate-qualified fields name a namespace relative to this crate.
      // Do not publish a global "crate" alias shared by unrelated crates.
      if (recordField && type && first==="crate" && path.length===3 && !nested.length && !inBlock &&
          managed && aliases && dep!==scope && dep===item.via && item.name===path[2] &&
          tsName(path[1])===path[1] && ["struct","type"].includes(item.def.kind)) {
        const ref=compilerType(item,false,"crate-types");
        if (ref) return {name:path.join("."),packageType:{...ref,crateModule:path[1]}};
      }
      if (type && !nested.length && !inBlock && aliases && managed && !absolute && !anchored &&
          !scalarEnum(item.def) && !indexEnum(item.def) && (regionAlias || !genericShape(item.def)) && item.via!==scope &&
          item.name===path.at(-1) && (!local || (path.length===typeParents.length+2 && privateModule && !typedMacro(item.def)))) {
        // Keep crate-visible names out of the public type namespace. All
        // members of one local module path must select the same namespace.
        const internal=!!local && origin.def.module.crate===scope.crate;
        const prefix=internal ? "crate-types/" : "types/";
        const ref=compilerType(item,typeParents.length>0,internal && item.via.crate===scope.crate ? "crate-types" : "types");
        if (ref) {
          if (local) {
            let spec=ref.spec;
            for (const parent of typeParents.reverse()) {
              if (tsName(parent.local)!==parent.local || parent.scope.crate.sourceRoot!==root)
                throw new SyntaxError("無法轉送型別命名空間 "+parent.local);
              const module=prefix+rustPath(parent.scope).replaceAll("::","/");
              externalTypes.request(resolve(file),{module,pkg:"compiler",source:spec,name:parent.local,local:parent.local,namespace:true});
              spec=module;
            }
            if (spec!==prefix+rustPath(origin.def.module).replaceAll("::","/")) throw new SyntaxError("型別命名空間衝突 "+first);
            packageModules.set(first,{source:origin.def.module,spec});
            return {name:[moduleName(scope,first),...path.slice(1)].join("."),packageType:{...ref,spec}};
          }
          const namespace=path.slice(0,-1).map(tsName).join("__");
          return {name:namespace+"."+item.name,packageType:{...ref,namespace}};
        }
      }
      // Only bind verified members when the enclosing module is
      // unavailable. Keep the full Rust path for visibility and identity.
      const def=item.def;
      // A module may expose a variant directly through pub use Enum::* or
      // a renamed pub use. Its final segment already names the value.
      const forwarded=item.variant && !item.name.includes(".") ? item.variant : undefined;
      const variantSuffix=item.variant && !forwarded ? "."+item.variant : "";
      if (local && !inBlock && !nested.length && aliases && managed &&
          privateModule && origin.def.module.crate.sourceRoot===root) {
        if (path.length===2 && !item.variant && item.name===path[1] && def.name===item.name &&
            (type ? def.kind==="struct" : def.kind==="const") && def.vis==="crate") {
          const provider=tableProvider(scope,def);
          if (provider && load(origin.def.module.file)===undefined) {
            bindTable(first,origin.def.module,provider);
            return {name:moduleName(scope,first)+"."+item.name};
          }
        }
        if (!type && path.length===2 && !item.variant && item.name===path[1] && item.name!=="__proto__" && validString(def) &&
            visible(item,scope) && (def.vis!=="crate" || def.owner.crate===scope.crate) &&
            load(origin.def.module.file)===undefined && load(def.owner.file)===undefined) {
          const view=stringModules.get(first) ?? {via:origin.def.module,members:new Map<string,SymbolDef>()};
          if (view.via!==origin.def.module) throw new SyntaxError("字串模組名稱衝突 "+first);
          view.members.set(item.name,def);
          stringModules.set(first,view);
          return {name:moduleName(scope,first)+"."+item.name,stringValue:true};
        }
        const last=path.length-(variantSuffix ? 2 : 1);
        if (((def.kind==="enum" && (projectable(def) || def.expandedEnum)) || (def.applied && variantSuffix)) &&
            last>0 && item.name.split(".")[0]===path[last] && !def.inferred && !def.generated && !def.expansion &&
            def.owner.crate.sourceRoot===root && def.owner.file!==scope.file &&
            load(origin.def.module.file)===undefined && canProjectAlias(def)) {
          const alias=[moduleName(scope,first),...path.slice(1,last)].join("__");
          const modules=enumModules.get(first) ?? new Map<string,EnumView>();
          const view:EnumView=modules.get(alias) ?? {via:item.via,members:new Map()};
          if (view.via!==item.via) throw new BindingConflict("列舉命名空間名稱衝突 "+alias);
          view.members.set(path[last],{def,variant:forwarded});
          modules.set(alias,view);
          enumModules.set(first,modules);
          const name=alias+"."+path[last];
          if (!forwarded && def.unitOnly) qualifiedUnits.set(name,def);
          // The namespace exports the constructor object and its Variant type.
          const typed=type && def.expandedEnum && def.layout==="tuple" && !forwarded;
          return {name:name+variantSuffix,layout:typed ? undefined : def.layout,generic:!!def.applied || !!genericShape(def)};
        }
        wholeModules.add(first);
      }
      if (!type && !local && !nested.length && aliases && managed && def.dispatch && item.via===def.owner &&
          def.owner!==scope && load(def.owner.file)===undefined) {
        const alias="$"+path.filter(Boolean).join("$");
        return {name:alias,binding:{...use,path,local:alias}};
      }
      if (!local && !nested.length && aliases && managed && def.kind==="enum" &&
          (def.expandedEnum || projectable(def)) && def.owner.file!==scope.file &&
          item.via.crate.sourceRoot===root && def.owner.crate.sourceRoot===root &&
          load(def.owner.file)===undefined && (item.via===def.owner || load(item.via.file)===undefined)) {
        const enumPath=path.slice(0,path.length-(variantSuffix ? 1 : 0));
        const namespace=enumPath.slice(0,-1).filter(Boolean).map(tsName).join("__");
        const exported=item.name.split(".")[0];
        if (!namespace || enumPath.at(-1)!==exported) throw new SyntaxError("無法綁定列舉 "+path.join("::"));
        const name=namespace+"."+exported;
        if (!forwarded && def.unitOnly) qualifiedUnits.set(name,def);
        return {name:name+variantSuffix,layout:def.layout,generic:!!genericShape(def),
          binding:{...use,path:enumPath,local:namespace,enumNamespace:true}};
      }
      let binding:Use|undefined;
      let base=local && !inBlock ? moduleName(scope,first) : tsName(first);
      if (anchored && dep.file===scope.file) base=dep.inline.map(tsName).join(".");
      else if (!local) {
        const modulePath=path.slice(0,count);
        const root=absolute ? "$extern_"+prefix[1] : first;
        base=anchored ? "$"+modulePath.join("$") : [root,...modulePath.slice(prefix.length)].join("__");
        binding={...use,path:modulePath,local:base};
        if (anchored && !nested.length && !inBlock && dep.crate===scope.crate && !dep.inline.length)
          anchoredModules.set(dep,base);
        base=tsName(base);
      }
      const suffix=path.slice(count).map((part,i)=>i+count===path.length-1 ? part : tsName(part));
      if (type && local && !nested.length && !inBlock && explicitUse && path.length===2 &&
          def.unitOnly && def.owner===dep && item.name===path[1] && def.name===item.name) {
        const ts=load(dep.file);
        if (ts && hasExport(ts,def)) qualifiedUnits.set(base+"."+item.name,def);
      }
      if (!type && item.def.unitStruct) checkUnitProvider(item.def);
      return {name:[base,...suffix].filter(Boolean).join("."),staticArity,layout:item.def.layout,unitStruct:item.def.unitStruct,
        recordParams:type && (recordField || def.recordRegions || def.layout==="tuple") ? recordParams(item,path.join("::")) : undefined,
        stringValue:!type && validString(item.def),binding};
    };
    if(aliases&&managed)resolveItems.deriveType=(u,group)=>{
      const scope=scopeAt([]),item=imported(scope,u),def=item?.def;
      if(!item||item.variant||!visible(item,scope)||def?.kind!=="macro"||u.glob||u.vis||u.extern)return;
      const provider=def.owner.crate;
      if(provider.macros.get(def.name)!==def||def.owner.parent)return;
      if(def.derive&&provider.sourceRoot===root&&!load(provider.entry)){
        let spec=provider.name;
        if(group&&group.length>1){
          if(!group.includes(u)||!group.every(entry=>entry.group===u.group&&entry.group!==undefined&&
            !entry.glob&&!entry.vis&&!entry.extern&&provider.macros.get(entry.path.at(-1)!)?.derive&&
            imported(scope,entry)?.def===provider.macros.get(entry.path.at(-1)!)))return;
          spec+="::{"+group.map(entry=>entry.path.at(-1)).join(", ")+"}";
        }
        return {attribute:false,name:def.name,spec:deriveType(provider,spec)};
      }
      // Only the registry attribute paired with its declared derive helper
      // can enter the derive_where grammar. Arbitrary attributes may rewrite data.
      if(def.proc?.attribute&&packageRoots.has(provider.sourceRoot)&&provider.name==="derive_where"&&def.name==="derive_where"&&
         provider.macros.get("DeriveWhere")?.deriveHelpers?.includes(def.name)){
        const id=rustPath(def.owner,def.name);
        const spec=typePaths.request(resolve(file),id,join(out,"@deps",provider.name+".attribute.d.ts"),
          "export type "+def.name+" = { readonly attribute: "+JSON.stringify(id)+" };\n",provider.name);
        return {attribute:true,name:def.name,spec};
      }
    };
    resolveItems.isDerive=(name,nested,helper)=>{
      const scope=scopeAt(nested);
      const accepts=(def?:SymbolDef)=>def?.derive===true &&
        (helper===undefined || def.deriveHelpers?.includes(helper)===true);
      return scope.uses.some(u=>!u.glob && u.local===name && accepts(imported(scope,u)?.def)) ||
        accepts(lookup(scope,name,new Set())?.def);
    };
    if (aliases && managed) resolveItems.compositeAlias=(name,region,body,uses)=>{
      const scope=aliasScope ?? scopeAt([]),consumed=new Set<string>(),specs=new Map<string,string>();
      const providers=new Set<string>(),members=new Set([name]),children=new Map<Scope,string>();
      const queries=new Map<string,{field:string;key:string;spec:string;name:string}>();
      const exports:string[]=[],parts:string[]=[],bounds:string[]=[];
      let base:SymbolDef|undefined;
      function binding(id:string) {
        const matches=uses.filter(u=>u.local===id && !u.glob);
        const u=matches[0],item=u && imported(scope,u);
        if (matches.length!==1 || !item || !visible(item,scope) || item.variant || item.def.vis!=="pub")
          throw new SyntaxError("無法解析 trait 約束匯入 "+id);
        return {u,item};
      }
      function record(id:string,spec:string) {
        consumed.add(id);
        specs.set(id,spec);
      }
      const reader=new BoundReader(body,region,path=>{
        const id=path[0],{u,item}=binding(id);
        const ref=compilerType(item,true,"public");
        if (!ref || path.length!==1 || u.vis) throw new SyntaxError("無法解析關聯型別 "+id);
        record(id,ref.spec);
        return {...ref,name:id,identity:rustPath(item.def.owner,item.def.name)};
      });
      function sourceReader(def:SymbolDef) {
        const header=def.resultTrait!;
        return new BoundReader(header.body,header.region,path=>{
          const item=follow(def.owner,path);
          const ref=item && visible(item,def.owner) && compilerType(reference(item.def),false);
          if (!item || !ref) throw new SyntaxError("無法解析 trait 方法型別 "+path.join("::"));
          return {...ref,name:"import("+JSON.stringify(ref.spec)+")."+item.def.name,
            identity:rustPath(item.def.owner,item.def.name)};
        });
      }
      do {
        const id=reader.id(),{u,item}=binding(id),{def,via}=item;
        const args:string[]=[];
        if (def.kind!=="trait" || def.owner.crate.sourceRoot!==root || def.owner.inline.length ||
            def.generated || def.expansion || def.lifetimes && def.lifetimes!==1)
          throw new SyntaxError("未支援的 trait 約束 "+id);
        if (def.lifetimes) {
          reader.expect("<","'",region);
          args.push("$"+region);
        }
        if (!u.vis && def.resultTrait?.parent && reader.take(",")) {
          const field=reader.id();
          reader.expect("=");
          const result=reader.type();
          reader.expect(">");
          const parent=follow(def.owner,[def.resultTrait.parent]);
          if (!parent?.def.resultTrait || !visible(parent,def.owner) || load(def.owner.file)!==undefined)
            throw new SyntaxError("無法確認關聯型別父 trait "+id);
          const constraint=sourceReader(parent.def).result(field,result.key);
          const methods=sourceReader(def).methods(field);
          const output=target(def.owner.file).replace(/\.ts$/,"."+def.name+".trait.d.ts");
          const source=typePaths.request(resolve(file),rustPath(def.owner,def.name),output,()=>
            "export type "+def.name+"<$"+def.resultTrait!.region+", R extends { "+field+": "+constraint+" }> = {\n"+methods+"\n};\n");
          const spec=rustPath(via).replaceAll("::","/");
          externalTypes.request(resolve(file),{module:spec,pkg:"compiler",source,name:def.name,local:item.name});
          record(id,spec);
          queries.set(rustPath(def.owner,def.name),{field,key:result.key,spec,name:item.name});
          parts.push(id+"<$"+region+", { "+field+": "+result.ts+" }>");
          continue;
        }
        if (def.lifetimes) reader.expect(">");
        const ts=load(def.owner.file);
        if (u.vis!=="pub" || def.owner.parent!==scope || !ts || !hasExport(ts,def))
          throw new SyntaxError("無法確認已輸出的 trait "+id);
        const path=JSON.stringify(modulePath(dest,target(def.owner.file)));
        const head=ts.split("\n").find(line=>new RegExp("^export (abstract class|interface|type) "+def.name+"<").test(line));
        if (!head) throw new SyntaxError("缺少 trait 型別 "+id);
        const extra=head.match(/Self extends Types & (\w+Bounds)<\$\w+, Self>>/);
        if (extra) {
          exports.push("import type { "+extra[1]+" } from "+path+";");
          bounds.push(extra[1]+"<$"+region+", T>");
          // A secondary supertrait can live in another module. Resolve the
          // names in the declaring module, where the bound was translated.
          const line=ts.split("\n").find(l=>l.startsWith("export type "+extra[1]+"<"));
          for (const arg of line?.split(" = ")[1]?.split(" & ") ?? []) {
            const local=/^(\w+)<\$\w+, T>;?$/.exec(arg)?.[1];
            const bound=local && follow(def.owner,[local]);
            if (bound && bound.def.kind==="trait" && visible(bound,def.owner))
              providers.add(rustPath(bound.def.owner,bound.def.name));
          }
        }
        if (extra || head.includes("Self extends Types>")) {
          const parent=def.traitHeader?.parent;
          if (parent) {
            const dep=follow(def.owner,[parent])?.def;
            if (!dep?.associatedBody || (base && dep!==base)) throw new SyntaxError("關聯型別來源不一致 "+id);
            base=dep;
          } else if (!def.traitAlias) throw new SyntaxError("無法確認關聯型別來源 "+id);
          args.push("T");
        } else if (!def.lifetimes || !head.includes(" = unknown>")) throw new SyntaxError("未支援的 trait 參數 "+id);
        // Only the actual bounds (including inherited methods) supply
        // context calls. Additional public reexports do not imply a bound.
        for (const member of def.traitAlias?.members ?? [def.name]) {
          providers.add(rustPath(def.owner,member));
          const declaration=ts.split("\n").find(line=>line.startsWith("export abstract class "+member+"<"));
          const parent=declaration?.match(/ extends (\w+)<Self> \{$/)?.[1];
          if (parent && def.owner.names.get(member)?.firstParent===parent)
            providers.add(rustPath(def.owner,parent));
        }
        members.add(id);
        children.set(def.owner,ts);
        exports.push("import type { "+def.name+(id===def.name ? "" : " as "+id)+" } from "+path+";");
        exports.push("export type { "+id+" };");
        parts.push("s."+id+"<"+args.join(", ")+">");
      } while (reader.take("+"));
      const multiple=[...scope.names.values()].filter(d=>d.compositeAlias).length>1;
      const ns=multiple ? "s"+name : "s";
      if (reader.i!==body.length || !base || !bounds.length || uses.some(u=>u.local===ns) || scope.names.has(ns))
        throw new SyntaxError("無法確認複合 trait 約束 "+name);
      const fields=new Set<string>(),tokens=base.associatedBody!;
      for (let i=0;i<tokens.length;i++) if (tokens[i]==="type") fields.add(tokens[i+1]);
      associatedTypes(base.name,tokens,fields);
      const backend=modulePath(dest,join(dirname(target(base.owner.file)),base.name+".ts"));
      exports.unshift("import type { Types } from "+JSON.stringify(backend)+";");
      exports.push("export type Backend<$"+region+", T extends Types> = Types & "+bounds.join(" & ")+";");
      exports.push("export type { Types };",
        "export type Context<R, S extends Types, C extends Backend<R, C>> = "+name+"<R, C> & Backend<R, C> & {",
        "    [K in keyof Types]: [S[K]] extends [C[K]] ? S[K] : never;",
        "};");
      const local="@"+basename(dest,".ts")+(multiple ? "."+name : "");
      // Include only verified public traits from the same child modules.
      // Keep this set independent of which consumer asks for the file first.
      for (const u of scope.uses) {
        if (u.vis!=="pub" || u.glob || u.path.length!==3 || u.path[0]!=="self" ||
            members.has(u.local) || tsName(u.local)!==u.local) continue;
        const item=imported(scope,u);
        if (!item || item.def.owner!==item.via || item.def.kind!=="trait" || item.def.vis!=="pub" ||
            item.vis!=="pub" || !children.has(item.via) || !hasExport(children.get(item.via)!,item.def)) continue;
        const path=JSON.stringify(modulePath(dest,target(item.via.file)));
        members.add(u.local);
        exports.push("export type { "+item.name+(item.name===u.local ? "" : " as "+u.local)+" } from "+path+";");
      }
      const groups=new Map<string,string[]>();
      for (const u of uses) {
        const spec=specs.get(u.local);
        if (!spec) continue;
        const id=binding(u.local).item.name;
        if (!groups.has(spec)) groups.set(spec,[]);
        groups.get(spec)!.push(id+(u.local===id ? "" : " as "+u.local));
      }
      const imports=[...groups].map(([spec,names])=>"import type { "+names.join(", ")+" } from "+JSON.stringify(spec)+";");
      const render=(prefix:string)=>"export type "+name+"<$"+region+", T extends "+prefix+"Backend<$"+region+", T>> = "+
        parts.map(part=>part.replace(/^s\./,prefix)).join("\n    & ")+";";
      const path=modulePath(target(file),join(dirname(dest),local+".ts"));
      typePaths.request(resolve(file),rustPath(scope,"@bounds"+(multiple ? "."+name : "")),join(dirname(dest),local+".d.ts"),()=>
        [...imports,...exports,render("")].join("\n")+"\n");
      return {namespace:'import type * as '+ns+' from "./'+local+'";',consumed,imports,code:render(ns+"."),path,members,providers,queries,fields,basis:rustPath(base.owner,base.name)};
    };
    if (aliases && managed) resolveItems.contextTrait=(body,regions,uses)=>{
      const scope=scopeAt([]);
      const {slot,alias,region,fields,parents}=contextBinding(body,regions);
      function binding(id:string) {
        const entries=uses.filter(u=>u.local===id && !u.glob);
        const u=entries[0],item=u && imported(scope,u);
        if (entries.length!==1 || u.vis || !item || !visible(item,scope) || item.variant || item.def.vis!=="pub")
          throw new SyntaxError("無法確認父 trait 匯入 "+id);
        return {u,item};
      }
      const {item:origin}=binding(alias),def=origin.def,base=def.compositeAlias;
      if (!base || def.owner!==scope.parent || origin.via!==def.owner || def.owner.inline.length)
        throw new SyntaxError("無法確認關聯型別別名 "+alias);
      const project=createResolver(file,target(def.owner.file),load,true,typePaths,externalTypes,def.owner);
      const view=project.compositeAlias!(def.name,base.region,base.body,def.owner.uses);
      if (fields.size!==view.fields.size || [...fields].some(id=>!view.fields.has(id)))
        throw new SyntaxError("關聯型別清單與 "+view.basis+" 不符");
      const paths=new Map<string,string>(),queryNames=new Map<string,string>(),parts:string[]=[],seen=new Set<string>();
      const boundTypes=new Map<string,{arity:number;minimum:number;lifetimes:number}>();
      const reader=new BoundReader(parents,region,path=>{
        const id=path[0],{item}=binding(id);
        const ref=compilerType(item,true,"public");
        if (path.length!==1 || !ref) throw new SyntaxError("無法確認父 trait 參數 "+id);
        paths.set(id,ref.spec);
        boundTypes.set(id,ref);
        return {...ref,name:id,identity:rustPath(item.def.owner,item.def.name)};
      });
      const sources:{name:string;body:string[];ts:string;region?:string;parent?:string}[]=[];
      const markers:string[]=[];
      const targetType='Self["'+slot+'"]';
      let inherited=false,deref=false;
      do {
        const id=reader.id();
        if (seen.has(id)) throw new SyntaxError("重複父 trait "+id);
        seen.add(id);
        if (!uses.some(u=>u.local===id)) {
          const marker=resolveItems.standardBound?.([id]);
          if (!marker?.empty) throw new SyntaxError("無法確認隱含父 trait "+id);
          markers.push(id);
          paths.set(id,marker.spec);
          parts.push(id);
          continue;
        }
        const {item,u}=binding(id),trait=item.def;
        if (trait.kind!=="trait" || trait.generated || trait.expansion || trait.inferred)
          throw new SyntaxError("無法確認父 trait "+id);
        const identity=rustPath(trait.owner,trait.name);
        const query=view.queries.get(identity);
        if (query) {
          reader.expect("<","'",region,",",query.field,"=");
          const result=reader.type();
          reader.expect(">");
          if (result.key!==query.key) throw new SyntaxError("父 trait 回傳型別不符 "+id);
          paths.set(id,query.spec);
          queryNames.set(id,query.name);
          parts.push(id+"<$"+region+", { "+query.field+": "+result.ts+" }>");
          continue;
        }
        if (standardCrate(trait.owner.crate)) {
          const shape=trait.traitHeader?.body.join(" ");
          if (deref || trait.name!=="Deref" || trait.owner.crate.name!=="core" ||
              shape!=="type Target : ? Sized ; fn deref ( & self ) -> & Self :: Target ;")
            throw new SyntaxError("無法確認解參照 trait "+identity);
          reader.expect("<","Target","=","Self","::",slot,">");
          const output=join(out,"@deps","sysroot-core",...identity.split("::").slice(1))+".target.d.ts";
          const source=typePaths.request(resolve(file),"target:"+identity,output,()=>
            'export type Deref<T extends { Target: unknown }> = { deref(): T["Target"] };\n');
          const route=sysroot.has(u.path[0]) ? u.path.slice(0,-1).join("/") : rustPath(item.via).replaceAll("::","/");
          const spec="traits/"+route;
          externalTypes.request(resolve(file),{module:spec,pkg:"sysroot-"+route.split("/")[0],source,name:trait.name,local:item.name});
          paths.set(id,spec);
          parts.push(id+"<{ Target: "+targetType+" }>");
          deref=true;
          continue;
        }
        const header=trait.traitHeader,ts=load(trait.owner.file);
        if (!header || !ts || !hasExport(ts,trait) || trait.owner.parent!==def.owner)
          throw new SyntaxError("缺少父 trait 實作 "+id);
        sources.push({name:trait.name,ts,...header});
        const args:string[]=[];
        if (header.region) {
          reader.expect("<","'",region,">");
          args.push("$"+region);
        }
        if (header.parent) {
          const dep=follow(trait.owner,[header.parent])?.def;
          if (!dep?.associatedBody || rustPath(dep.owner,dep.name)!==view.basis)
            throw new SyntaxError("父 trait 關聯型別來源不符 "+id);
          args.push("Self");
          inherited=true;
        }
        parts.push(id+(args.length ? "<"+args.join(", ")+">" : ""));
      } while (reader.take("+"));
      if (!inherited || !deref || reader.i!==parents.length) throw new SyntaxError("無法確認 trait 上下文 "+alias);
      const groups=new Map<string,string[]>();
      // Match Rust's explicit use order, including names inside a group.
      const order=[...paths.keys()].sort((a,b)=>uses.findIndex(u=>u.local===a)-uses.findIndex(u=>u.local===b));
      for (const id of order) {
        const spec=paths.get(id)!;
        const name=queryNames.get(id) ?? (uses.some(u=>u.local===id) ? binding(id).item.name : id);
        if (!groups.has(spec)) groups.set(spec,[]);
        groups.get(spec)!.push(name+(id===name ? "" : " as "+id));
      }
      const renderImports=(omit:string[])=>[...groups].flatMap(([spec,names])=>{
        const ids=names.filter(id=>!omit.includes(id));
        return ids.length ? ["import type { "+ids.join(", ")+" } from "+JSON.stringify(spec)+";"] : [];
      });
      const imports=renderImports([]);
      imports.push("import type { Types, Context } from "+JSON.stringify(view.path)+";");
      // Share the backend type between the abstract base and the trait.
      // Keep the slot constraint and implicit prelude in one declaration.
      const projectContext=(helpers:string[],views:Map<string,string>)=>{
        const local="@"+basename(dest,".ts"),parent=JSON.stringify(view.path);
        const content=[
          "import type { Types, Backend, "+def.name+" as Parent } from "+parent+";",
          "export type { Types };",
          ...views.values(),
          ...markers.map(id=>"export type { "+id+" } from "+JSON.stringify(paths.get(id))+";"),
          // Project slots both ways so a method can pass S[K] directly to
          // its context and a wider or narrower implementation is rejected.
          'export type Context<R, S extends Types & { '+slot+': Backend<R, S["'+slot+'"]> }> = Types & {',
          '    [K in keyof Types]: S["'+slot+'"][K];',
          '} & {',
          '    '+slot+': Parent<R, S["'+slot+'"]> & Backend<R, S["'+slot+'"]> & { [K in keyof Types]: S[K] };',
          "};",
        ];
        if (helpers.length) {
          runtimeCompatUsers.add(resolve(file));
          content.push('export type { '+helpers.join(", ")+' } from "'+compatSpecifier+'";');
        }
        typePaths.request(resolve(file),rustPath(scope,"@context"),join(dirname(dest),local+".d.ts"),()=>content.join("\n")+"\n");
        return [...renderImports(markers),'import type { '+["Types","Context",...markers,...helpers,...views.keys()].join(", ")+' } from "./'+local+'";'];
      };
      // Only a unique direct supertrait can supply this method. Check its
      // Rust receiver and associated slots as well as the emitted signature.
      const parentTransform=(name:string,field:string,mutable:boolean,effect=false)=>{
        const matches:string[]=[];
        for (const source of sources) {
          const {body,ts,parent,region}=source;
          for (let i=0;i<body.length;i++) {
            if (["(","[","{"].includes(body[i])) { i=groupEnd(body,i)-1; continue; }
            if (body[i]!=="fn" || body[i+1]!==name) continue;
            const prefix="export type "+source.name+"<"+(region ? "$"+region+", " : "")+"Self extends Types> = {";
            const lines=ts.split("\n"),start=lines.indexOf(prefix),stop=lines.indexOf("}",start+1);
            const reader=new BoundReader(body,"",()=>{throw new SyntaxError("不支援的父方法型別");});
            reader.i=i+2;
            reader.expect("(","&");
            if (!parent || !fields.has(field) || (reader.take("mut") && !mutable) || start<0 || stop<0)
              throw new SyntaxError("無法確認父方法 "+name);
            reader.expect("self",",");
            const first=reader.id();
            reader.expect(":","Self","::",field);
            const ty='Self["'+field+'"]';
            let signature=name+"(this: Self, "+first+": "+ty;
            if (effect) {
              reader.take(",");
              reader.expect(")",";");
              signature+="): void;";
            } else {
              reader.expect(",");
              const second=reader.id();
              reader.expect(":","bool");
              reader.take(",");
              reader.expect(")","->","Self","::",field,";");
              signature+=", "+second+": bool): "+ty+";";
            }
            if (!lines.slice(start,stop).includes("    "+signature))
              throw new SyntaxError("父方法匯出不符 "+name);
            matches.push(signature);
          }
        }
        if (matches.length!==1) throw new SyntaxError("無法確認唯一父方法 "+name);
        return matches[0];
      };
      // Option's inner name belongs to the trait's module, not the caller.
      const resultEnums=new Map<string,SymbolDef>();
      const predicateSpec=(type:string,method:string)=>{
        const def=resultEnums.get(type);
        const match=def?.owner.enumMatches?.get(def.name)?.find(m=>m.id===method);
        if (!def || !match || !match.arms.every(a=>a.value==="true" || a.value==="false")) return;
        const spec=ordinalSpec(def);
        if (spec && matchedEnums.has(def)) return spec;
      };
      const contextProviders=uses.filter(u=>{
        if (u.glob || u.vis) return false;
        const item=imported(scope,u);
        return item && visible(item,scope) && view.providers.has(rustPath(item.def.owner,item.def.name));
      });
      const contextCall=(name:string,args:string[],implicit:boolean)=>{
        const matches=new Map<SymbolDef,string>();
        if (implicit && sources.some(s=>methodOffset(s.body,name)>=0))
          throw new SyntaxError("父方法遮蔽解參照 "+name);
        for (const u of contextProviders) {
          const item=imported(scope,u),trait=item?.def,header=trait?.traitHeader;
          if (!item || !trait || !header?.parent || matches.has(trait)) continue;
          const i=methodOffset(header.body,name);
          if (i<0) continue;
          const parent=follow(trait.owner,[header.parent])?.def,ts=load(trait.owner.file);
          if (!parent || rustPath(parent.owner,parent.name)!==view.basis || !ts)
            throw new SyntaxError("無法確認上下文方法 "+name);
          // The trait and caller may use different local names and lifetimes.
          // Compare the resolved definitions before accepting a slot result.
          const argument=(id:string,actual:string)=>{
            const match=/^(\w+)<\$(\w+)>$/.exec(actual);
            if (!match || match[2]!==region) return false;
            const source=follow(trait.owner,[id]);
            return !!source && !source.variant && visible(source,trait.owner) &&
              source.def.lifetimes===1 && source.def.parameters?.length===0 &&
              binding(match[1]).item.def===source.def;
          };
          for (const arg of args) if (/^(?:bool|[ui](?:8|16|32|64|128|size)|f(?:32|64))$/.test(arg) && lookup(trait.owner,arg,new Set()))
            throw new SyntaxError("無法確認上下文純量來源 "+arg);
          let result=contextResult(header.body,i,fields,ts,trait.name,name,args,
            header.region ? {name:header.region,argument} : undefined);
          if (result.startsWith("Option<")) {
            const inner=result.slice(7,-1);
            if (trait.owner.typePrelude===false || lookup(trait.owner,"Option",new Set()) ||
                (inner==="u64" && lookup(trait.owner,inner,new Set())))
              throw new SyntaxError("無法確認 Option 來源 "+name);
            if (inner!=="u64" && !inner.startsWith('Self["')) {
              const ref=lookup(trait.owner,inner,new Set());
              if (!ref?.def.unitOnly || ref.variant || !visible(ref,trait.owner))
                throw new SyntaxError("無法確認上下文列舉 "+inner);
              const key=rustPath(ref.def.owner,ref.def.name);
              resultEnums.set(key,ref.def);
              result="Option<"+key+">";
            }
          }
          matches.set(trait,result);
        }
        if (matches.size!==1) throw new SyntaxError("無法確認唯一上下文方法 "+name);
        return [...matches.values()][0];
      };
      const record=(b:RecordBinding)=>{
        const owner=originals.get(b.owner),d=owner?.names.get(b.name);
        if(!d||!owner||d.owner!==owner||d.kind!==b.kind||!b.owner.local||owner.inline.length)return;
        return compilerType(reference(d),false)?.spec;
      };
      return {imports,project:projectContext,predicateSpec,contextProviders,contextCall,record,parentTransform,boundTypes,consumed:new Set(paths.keys()),slot,alias,region,fields,parts};
    };
    resolveItems.standardIdentity=binding=>{
      const scope=scopeAt([]),item=imported(scope,binding);
      if (!item || item.variant || !visible(item,scope)) return;
      const def=item.def,id=rustPath(def.owner,def.name),core=def.owner.crate===sysroot.get("core");
      if (def.kind==="struct" && def.owner.crate===sysroot.get("alloc") && follow(scope,["","std","sync","Arc"])?.def===def) return "sharedBytes";
      if (def.unitOnly && def.deriveCopy) return "copyEnum";
      if (core && def.kind==="type" && def.neverType) return "never";
      if (scope.noPrelude || (scope.typePrelude ?? "std")!=="std" || lookup(scope,"Box",new Set())) return;
      const box=follow(scope,["","std","prelude","rust_"+scope.crate.edition,"Box"]);
      if (!box || box.def.owner.crate!==sysroot.get("alloc") || box.def.kind!=="struct" ||
          rustPath(box.def.owner,box.def.name)!=="alloc::boxed::Box") return;
      if (core && def.kind==="trait" && id==="core::any::Any") return "boxedAny";
      if (def.kind==="type" && def.dynamicBounds && def.owner.crate.sourceRoot===root) return "boxedTrait";
    };
    if (aliases && managed && sysroot.size) {
      function preludeIdentity(s:Scope,id:string,identity:string) {
        if (s.noPrelude || s.typePrelude===false || lookup(s,id,new Set())) return false;
        const t=follow(s,["",s.typePrelude ?? "std","prelude","rust_"+s.crate.edition,id])?.def;
        return !!t && standardCrate(t.owner.crate) && rustPath(t.owner,t.name)===identity;
      }
      // An opaque input records the source trait identity only. Calls
      // through the trait still need a separate dispatch implementation.
      resolveItems.boxedInput=binding=>{
        const scope=scopeAt([]),item=imported(scope,binding);
        if (!item || item.variant || !visible(item,scope) || !preludeIdentity(scope,"Box","alloc::boxed::Box")) return;
        const {def}=item;
        if (def.kind!=="trait" || def.lifetimes || def.owner.crate!==sysroot.get("core") ||
            rustPath(def.owner,def.name)!=="core::error::Error") return;
        const ref=packageType(item,new Set([0]),true);
        if (ref) return {spec:ref.spec,name:item.name};
      };
      resolveItems.stringField=nested=>preludeIdentity(scopeAt(nested),"String","alloc::string::String");
      resolveItems.vectorField=nested=>preludeIdentity(scopeAt(nested),"Vec","alloc::vec::Vec");
      resolveItems.boxedSlice=nested=>preludeIdentity(scopeAt(nested),"Box","alloc::boxed::Box");
      resolveItems.stringResult=nested=>{
        const scope=scopeAt(nested);
        return preludeIdentity(scope,"Result","core::result::Result") && preludeIdentity(scope,"String","alloc::string::String");
      };
      resolveItems.recordFactory=(binding,derived)=>{
        const scope=scopeAt([]),item=imported(scope,binding);
        if (!item || !visible(item,scope) || item.variant || binding.vis || binding.glob) return;
        const {def}=item,owner=def.owner;
        if (def.kind!=="struct" || def.vis!=="pub" || !def.initializerBody || def.generated || def.inferred ||
            def.expansion || owner.inline.length || owner.crate.sourceRoot!==root || (derived && !def.deriveDefault)) return;
        if (!preludeIdentity(scope,"Default","core::default::Default") ||
            (derived && !preludeIdentity(owner,"Default","core::default::Default"))) return;
        const fields=defaultFields(def.initializerBody,(id,element)=>{
          const arg=follow(owner,[element])?.def;
          if (!(arg && spanSymbol(arg)) && !preludeIdentity(owner,element,"alloc::string::String")) return;
          if (preludeIdentity(owner,id,"alloc::vec::Vec")) return {type:"string[]",value:"[]"};
          const set=follow(owner,[id])?.def;
          if (!set || set.owner.crate.sourceRoot!==root || set.kind!=="struct" || set.owner.inline.length ||
              set.generated || set.inferred || set.expansion || !preludeIdentity(set.owner,"Default","core::default::Default")) return;
          const hashSet=follow(set.owner,["FxHashSet"])?.def,hasher=follow(set.owner,["FxBuildHasher"])?.def;
          if (!hashSet || !hasher || hashSet.owner.crate!==hasher.owner.crate || hashSet.owner.crate.name!=="rustc_hash" ||
              hashSet.kind!=="type" || hashSet.name!=="FxHashSet" || hasher.kind!=="struct" || hasher.name!=="FxBuildHasher") return;
          if (!set.setField || set.owner.emptySets?.get(set.name)!==set.setField) return;
          return {type:"Set<string>",value:"new Set()"};
        });
        const types=declaredTypes(owner);
        if (!fields || !types.has(def.name)) return;
        const spec=requestTypes(owner,types,rustPath(owner,def.name));
        return recordFactory(binding.local,"import("+JSON.stringify(spec)+")."+def.name,fields,derived);
      };
      resolveItems.boxedUnit=(path,binding,key)=>{
        if (!["crate","super","self"].includes(path[0])) return;
        const scope=scopeAt([]),item=follow(scope,path),alias=imported(scope,binding);
        if (!item || item.variant || !visible(item,scope) || !alias || !visible(alias,scope) || alias.variant) return;
        const {def}=item,{owner,name}=def,bounds=alias.def.dynamicBounds;
        if (!def.unitStruct || def.generated || def.expansion || def.inferred || def.vis!=="pub" ||
            owner.inline.length || owner.file===file || owner.crate!==scope.crate || !bounds) return;
        const primary=alias.def.owner.names.get(bounds[0]),body=primary?.traitHeader?.body;
        if (!primary || !body || ![...owner.unitImpls?.get(name) ?? []].some(id=>follow(owner,[id])?.def===primary)) return;
        const ts=load(owner.file);
        if (ts===undefined) throw new SyntaxError("依賴未翻譯 "+relative(root,owner.file));
        // Check the runtime surface after erasure, without executing the dependency.
        const transpiler=new Bun.Transpiler({loader:"ts"}),js=transpiler.transformSync(ts);
        const methods=new RegExp("^export class "+name+" \\{\\n([\\s\\S]*?)^\\}","m").exec(js)?.[1];
        if (!methods || !transpiler.scan(js).exports.includes(name) || /^  constructor\([^)]+\)/m.test(methods)) return;
        for (let i=0;i<body.length;i++) if (body[i]==="fn") {
          const args=body.slice(i+3,groupEnd(body,i+2)-1);
          if (args.at(-1)===",") args.pop();
          const params=new RegExp("^  "+body[i+1]+"\\(([^)]*)\\) \\{","m").exec(methods)?.[1];
          if (params===undefined || (params ? params.split(",").length : 0)!==args.filter(t=>t===",").length) return;
        }
        const spec=load(alias.def.owner.file)===undefined ? dynamicType(alias.def) : modulePath(dest,target(alias.def.owner.file));
        const ctor="new () => import("+JSON.stringify(spec)+").";
        return [
          "import { "+name+" as "+key+"Impl } from "+JSON.stringify(modulePath(dest,target(owner.file)))+";",
          "const "+key+"Checked: "+ctor+primary.name+" = "+key+"Impl;",
          "const "+key+" = "+key+"Checked as "+ctor+alias.def.name+";",
        ].join("\n");
      };
      resolveItems.factoryModule=(source,pair)=>{
        const base="@"+basename(dest,".ts")+".defaults";
        runtimeCompatUsers.add(resolve(file));
        dependencyPaths.request(resolve(file),rustPath(scopeAt([]),"@defaults"),join(dirname(dest),base+".ts"),
          ()=>(pair ? 'export type { Pair } from "'+compatSpecifier+'";\n' : '')+source);
        return "./"+base;
      };
    }
    if (aliases && managed) resolveItems.associatedBound=(name,binding)=>{
      const scope=scopeAt([]);
      const item=binding ? imported(scope,binding) :
        scope.typePrelude!==false && !lookup(scope,name,new Set()) ?
          follow(scope,["",scope.typePrelude ?? "std","prelude","rust_"+scope.crate.edition,name]) : undefined;
      if (!item || item.variant || !visible(item,scope)) return false;
      const {def}=item;
      return def.kind==="trait" && !def.inferred && !def.generated && !def.foreign && !def.lifetimes &&
        (def.parameters?.length===0 || !!def.defaultTraitArgs) &&
        (standardCrate(def.owner.crate) || (!!binding && def.owner.crate.sourceRoot===root));
    };
    if (aliases && managed && sysroot.size) resolveItems.standardBound=(path,binding,kind,siblings)=>{
      const scope=scopeAt([]);
      let item:Resolved|undefined;
      if (binding) {
        item=imported(scope,binding);
        if (!item || !visible(item,scope)) return;
        for (const name of path.slice(1)) {
          item=member(item,name,new Set());
          if (!item || !visible(item,scope)) return;
        }
      } else if (path.length>1) {
        // A written crate prefix must resolve to the sysroot crate itself.
        // In particular, a local module named std is not the extern prelude.
        const lib=sysroot.get(path[0]);
        if (!lib || scope.noPrelude || scope.typePrelude===false ||
            follow(scope,[path[0]],undefined,false,true)?.def.module!==rootScope(lib)) return;
        item=follow(scope,path);
        if (!item || !visible(item,scope)) return;
      } else {
        if (scope.noPrelude || scope.typePrelude===false || lookup(scope,path[0],new Set())) return;
        const origin=scope.typePrelude ?? "std";
        item=follow(scope,["",origin,"prelude","rust_"+scope.crate.edition,path[0]]);
        if (!item || item.via.crate!==sysroot.get(origin)) return;
      }
      const {def,via}=item;
      if (item.vis!=="pub" || def.vis!=="pub" || def.kind!=="trait" || def.parameters?.length!==0 ||
          def.lifetimes || def.generated || def.inferred || def.expansion || def.foreign || item.variant ||
          tsName(def.name)!==def.name) return;
      const identity=rustPath(def.owner,def.name);
      function markerSource(d:SymbolDef) {
        const id=rustPath(d.owner,d.name);
        const output=target(d.owner.file).replace(/\.ts$/,"."+[...d.owner.inline,d.name].join(".")+".trait.d.ts");
        return typePaths.request(resolve(file),"trait:"+id,output,()=>
          "declare const $trait: unique symbol;\nexport type "+d.name+" = { readonly [$trait]: "+JSON.stringify(id)+" };\n");
      }
      if (kind==="auto" && (!def.autoTrait || def.traitHeader?.body.length!==0 || def.traitHeader.parent)) return;
      if (!standardCrate(via.crate) || !standardCrate(def.owner.crate)) {
        if (!binding || kind==="iterator" || path.length>2 || !def.autoTrait || def.traitHeader?.body.length!==0 ||
            def.traitHeader.parent || via.crate.sourceRoot!==root || def.owner.crate.sourceRoot!==root) return;
        if (path.length===2) {
          if (item.name!==path[1] || !imported(scope,binding)?.def.module) return;
          const source=markerSource(def);
          const spec="traits/"+rustPath(via).replaceAll("::","/");
          externalTypes.request(resolve(file),{module:spec,pkg:"compiler",source,name:def.name,local:item.name});
          return {spec,name:item.name,empty:true,marker:true};
        }
        // Keep the public route, but brand each auto trait at its definition
        // so different glob reexports refer to the same type.
        const group=binding.group===undefined ? [] : siblings?.filter(u=>u.group===binding.group) ?? [];
        const members=new Map<string,SymbolDef>();
        for (const u of group.length>1 ? group : [binding]) {
          const m=imported(scope,u);
          if (!m || m.via!==via || m.vis!=="pub" || !visible(m,scope) ||
              !m.def.autoTrait || m.def.vis!=="pub" || m.def.traitHeader?.body.length!==0 ||
              m.def.traitHeader.parent || m.def.generated || m.def.inferred || m.def.expansion ||
              m.def.foreign || m.def.lifetimes || m.def.parameters?.length!==0 ||
              m.def.owner.crate.sourceRoot!==root || tsName(m.def.name)!==m.def.name) {
            // Other members of a grouped use can occupy different namespaces.
            members.clear();
            members.set(item.name,def);
            break;
          }
          members.set(m.name,m.def);
        }
        const names=[...members.keys()];
        const route=rustPath(via,names.length===1 ? names[0] : "{"+names.join(", ")+"}");
        const exports=[...members].map(([name,d])=>{
          const source=markerSource(d);
          return "export type { "+d.name+(d.name===name ? "" : " as "+name)+" } from "+JSON.stringify(source)+";";
        });
        const output=target(via.file).replace(/\.ts$/,"."+[...via.inline,...names].join(".")+".bounds.d.ts");
        const spec=typePaths.request(resolve(file),route,output,()=>exports.join("\n")+"\n",route);
        return {spec,name:item.name,empty:true,marker:true};
      }
      const pkg="sysroot-"+def.owner.crate.name;
      const output=join(out,"@deps",pkg,...identity.split("::").slice(1))+".trait.d.ts";
      const exact=def.name==="ExactSizeIterator" && def.owner.crate===sysroot.get("core");
      if (kind==="iterator" && !exact) return;
      if (exact) {
        const canonical=follow(scope,["","core","iter","ExactSizeIterator"]);
        const header=def.traitHeader;
        if (canonical?.def!==def || header?.parent!=="Iterator" ||
            !header.body.join(" ").includes("fn len ( & self ) -> usize {")) return;
        runtimeCompatUsers.add(resolve(file));
      }
      const source=typePaths.request(resolve(file),"trait:"+identity,output,()=>exact ?
        'export type { ExactSizeIterator } from "'+compatSpecifier+'";\n' :
        "declare const $trait: unique symbol;\nexport type "+def.name+" = { readonly [$trait]: "+JSON.stringify(identity)+" };\n");
      // Keep the public sysroot route (std::fmt may reexport alloc::fmt)
      // while the unique type identity follows the original core trait.
      const prefix=binding?.path[0]==="" ? binding.path.slice(1) : binding?.path;
      const direct=prefix && sysroot.has(prefix[0]) && prefix.every(id=>/^\w+$/.test(id));
      const route=!binding && path.length>1 ? path.slice(0,-1) :
        direct ? [...prefix,...path.slice(1)].slice(0,-1) : rustPath(via).split("::");
      const namespaceDepth=Math.max(0,path.length-2);
      const baseDepth=route.length-namespaceDepth;
      if (baseDepth<1 || !route.slice(baseDepth).every((id,i)=>id===path[i+1])) return;
      let spec="traits/"+route.join("/");
      const provider="sysroot-"+route[0];
      const leaf={module:spec,pkg:provider,source,name:def.name,local:item.name};
      externalTypes.request(resolve(file),leaf);
      for (let i=route.length-1;i>=baseDepth;i--) {
        const name=route[i],parent="traits/"+route.slice(0,i).join("/");
        externalTypes.request(resolve(file),{module:parent,pkg:provider,source:spec,name,local:name,namespace:true});
        spec=parent;
      }
      return {spec,name:item.name,empty:def.traitHeader?.body.length===0,
        asBase:exact ? undefined : ()=>externalTypes.request(resolve(file),{...leaf,base:true})};
    };
    resolveItems.standardPrelude=(nested,names,globs=[])=>{
      const scope=scopeAt(nested);
      return !scope.noPrelude && scope.typePrelude!==false &&
        !names.some(name=>scope.names.has(name) || scope.localMacros.has(name) ||
          scope.uses.some(u=>!u.glob && u.local===name) || globs.some(u=>{
            const source=imported(scope,u);
            if (!source || source.def.external) return true;
            const ref=member(source,name,new Set());
            return ref && visible(ref,scope);
          }));
    };
    const directOwner=owner(resolve(file));
    const crate=dynamic?.owner.crate ?? directOwner;
    const joined=directOwner?.fragments?.includes(resolve(file));
    const prelude=aliases && managed && sysroot.size>0;
    // A directory can also be a batch of standalone inputs. Without a
    // crate there is no implicit import to discover for a scalar signature.
    if (crate && (joined || prelude || (aliases && managed))) resolveItems.implicitType=(name,nested,trait)=>{
      if (nested.length) return;
      const standardName=prelude && name!=="Option" && /^[A-Z]/.test(name);
      const scope=scopeAt(nested);
      // A local declaration (including a proc macro expansion) may be
      // outside the items being translated in this pass.
      // Reuse the same declaration as external consumers, never a value.
      if (aliases && managed) expandDeclarations(scope,new Set());
      const def=scope.names.get(name);
      if (!trait && aliases && managed && def?.kind==="struct" &&
          !scope.inline.length && scope.crate.sourceRoot===root && declaredTypes(scope).has(name)) {
        const binding:Use={path:["self",name],local:name,vis:"",glob:false};
        localDeclarations.set(binding,def);
        return binding;
      }
      if (!joined && !standardName && !trait) return;
      const existing=lookup(scope,name,new Set());
      // A use in another fragment is in scope in Rust, but the current
      // output still needs its own import. Do not duplicate public exports.
      if (joined && existing && (!trait || existing.def.kind==="trait") && !existing.variant && !existing.def.module && hasTypeName(existing)) {
        for (const u of scope.uses) {
          if (!u.glob && u.local!==name) continue;
          const path=u.glob ? [...u.path,name] : u.path;
          const binding:Use={path,local:name,glob:false,vis:""};
          const candidate=imported(scope,binding);
          if (candidate && sameBinding(candidate,existing)) return binding;
        }
      }
      if (trait && !existing) {
        // Only an impl header may request a prelude trait here. Rust use
        // declarations never fall back to the prelude.
        const provider=preludeItem(scope,name);
        if (!provider || provider.variant || provider.def.kind!=="trait") return;
        const custom=scope.crate.explicitPrelude;
        const path=custom ? provider.via.crate===scope.crate
          ? ["crate",...rustPath(provider.via,name).split("::").slice(1)]
          : [...custom.path,name]
          : ["",scope.typePrelude || "std","prelude","rust_"+scope.crate.edition,name];
        const binding:Use={path,local:name,glob:false,vis:""};
        const candidate=imported(scope,binding);
        if (candidate && sameBinding(candidate,provider)) return binding;
        return;
      }
      if (!standardName || scope.typePrelude===false || existing) return;
      const origin=scope.typePrelude ?? "std";
      const lib=sysroot.get(origin);
      if (!lib) return;
      const path=["",origin,"prelude","rust_"+scope.crate.edition,name];
      const item=follow(scope,path);
      if (!item || item.variant || item.vis!=="pub" || !standardCrate(item.def.owner.crate) ||
          item.via.crate!==lib || !["enum","struct","type"].includes(item.def.kind)) return;
      return {path,local:name,glob:false,vis:""};
    };
    resolveItems.sliceElement=(name,nested,uses,frames)=>{
      const scope=scopeAt(nested);
      const use=uses.find(u=>!u.glob && u.local===name);
      const local=blockBinding(scope,{path:[name],local:name,vis:"",glob:false},frames,new Map(),false);
      const item=local ?? (use ? imported(scope,use) : lookup(scope,name,new Set()));
      if (!item?.def.sliceElement || !visible(item,scope) || item.def.inferred || item.def.generated) return;
      const provider=item.def.owner;
      const element=item.def.sliceElement;
      if (provider.uses.some(u=>!u.glob && u.local===element) || lookup(provider,element,new Set())) return;
      for (const glob of provider.uses.filter(u=>u.glob)) {
        const source=imported(provider,glob);
        if (!source || source.def.external || source.def.inferred || source.def.generated) return;
      }
      return element;
    };
    function checkUnitProvider(def:SymbolDef) {
      if (def.owner.file===file) return;
      const ts=load(def.owner.file);
      if (ts===undefined) throw new SyntaxError("依賴未翻譯 "+relative(root,def.owner.file));
      if (def.owner.inline.length || !hasExport(ts,def))
        throw new SyntaxError("缺少無欄位結構建構式 "+def.name);
    }
    // Modules such as std::str can qualify paths without replacing the
    // primitive in a type position. A type alias named str does replace it.
    function primitiveStr(scope:Scope,binding?:Use) {
      const item=binding ? imported(scope,binding) : lookup(scope,"str",new Set());
      return item ? !!item.def.module : !binding && !scope.uses.some(u=>!u.glob && u.local==="str");
    }
    resolveItems.primitiveStr=(nested,binding)=>primitiveStr(scopeAt(nested),binding);
    function validString(def:SymbolDef) {
      const owner=def.owner;
      return !!def.stringSource && owner.crate.sourceRoot===root && !owner.inline.length &&
        !def.generated && !def.inferred && !def.expansion && !def.foreign &&
        primitiveStr(owner);
    }
    function valueBinding(name:string,nested:string[],uses:Use[],frames:Use[][]) {
      if (!uses.some(u=>u.glob || u.local===name) && !frames.some(frame=>frame.some(u=>u.glob || u.local===name))) return;
      const scope=scopeAt(nested);
      const local=blockBinding(scope,{path:[name],local:name,vis:"",glob:false},frames,new Map(),false);
      const binding=uses.find(u=>!u.glob && u.local===name);
      const item=local ?? (binding ? imported(scope,binding) : lookup(scope,name,new Set()));
      if (item && !item.variant && visible(item,scope)) return item;
    }
    resolveItems.stringValue=(name,nested,uses,frames)=>{
      const item=valueBinding(name,nested,uses,frames);
      return !!item && validString(item.def);
    };
    resolveItems.unitValue=(name,nested,uses,frames)=>{
      const item=valueBinding(name,nested,uses,frames);
      if (!item?.def.unitStruct) return false;
      checkUnitProvider(item.def);
      return true;
    };
    // A grouped self and glob can share the same namespace. Resolve the
    // bare value before rendering it, while lexical shadows are known.
    resolveItems.globConstant=(name,uses)=>{
      if (!aliases || !managed) return;
      const scope=scopeAt([]);
      const globs=uses.filter(u=>u.glob && !u.vis);
      for (const u of uses) {
        if (!u.selfImport || u.vis || u.local==="_" || !globs.some(g=>g.path.join("::")===u.path.join("::"))) continue;
        const source=imported(scope,u),via=source?.def.module;
        if (!source || !via || via===scope || via.crate!==scope.crate || load(via.file)!==undefined) continue;
        const item=member(source,name,new Set());
        if (!item || item.variant || item.vis!=="crate" || !visible(item,scope) ||
            item.def.kind!=="const" || item.def.name!==name) continue;
        const provider=tableProvider(scope,item.def);
        if (!provider) continue;
        bindTable(u.local,via,provider);
        tableGlobs.set(name,{def:item.def,local:u.local});
        return moduleName(scope,u.local);
      }
    };
    resolveItems.globType=(name,nested,globs)=>{
      const scope=scopeAt(nested);
      // Use the directives from the current translation, which can be a
      // subset of the file. The emission pass checks ambiguity/visibility.
      return globs.some(u=>{
        const source=imported(scope,u);
        if (!source?.def.module) return false;
        const item=member(source,name,new Set());
        return !!item && !item.variant && hasTypeName(item) && !item.def.module && visible(item,scope);
      });
    };
    resolveItems.tuplePattern=(name,nested,uses)=>{
      if (!aliases || !managed || nested.length) return;
      const scope=scopeAt(nested);
      const binding=uses.find(u=>u.local===name && u.group!==undefined && !u.glob && !u.vis);
      if (!binding) return;
      const outer=imported(scope,binding)?.def;
      if (!outer?.enumBody || outer.layout!=="tuple" || outer.recordVariants) return;
      const via=outer.owner;
      if (via===scope || via.inline.length || via.crate.sourceRoot!==root || load(via.file)!==undefined) return;
      const locals=new Map<SymbolDef,string>();
      for (const u of uses.filter(u=>u.group===binding.group)) {
        const item=imported(scope,u);
        if (u.vis || u.glob || u.local==="_" || item?.via!==via || item.variant || item.route ||
            item.def.owner!==via || !item.def.enumBody || item.def.vis!=="pub" ||
            item.def.inferred || item.def.generated || item.def.expansion || locals.has(item.def) ||
            !visible(item,scope) || tsName(item.def.name)!==item.def.name) return;
        locals.set(item.def,u.local);
      }
      const members=tupleMembers(outer.enumBody);
      if (!members || members.some(m=>!m.path)) return;
      const pattern:TuplePattern=new Map();
      const group=new Map<string,typeof members>();
      for (const branch of members) {
        const inner=follow(via,branch.path!)?.def;
        if (!inner?.enumBody || inner===outer || !locals.has(inner)) return;
        const cases=tupleMembers(inner.enumBody);
        if (!cases) return;
        group.set(inner.name,cases);
        pattern.set(branch.name,{local:locals.get(inner)!,members:new Map(cases.map((c,i)=>[c.name,c.path ? i : null]))});
      }
      group.set(outer.name,members);
      if (group.size!==locals.size) return;
      const key=rustPath(via,outer.name);
      const imports=new Map<string,string>();
      const source=[...via.names.values()].filter(def=>locals.has(def))
        .map(def=>"pub enum "+def.name+" { "+def.enumBody!.join(" ")+" }").join("\n");
      const render=tupleProjection(key,outer.name,group,source,path=>{
        const item=follow(via,path);
        const def=item?.def;
        if (!item || !def?.enumBody || item.variant || !visible(item,via) || def.vis!=="pub" ||
            def.owner.crate.sourceRoot!==root || def.inferred || def.generated || def.expansion)
          throw new SyntaxError("無法確認列舉欄位 "+path.join("::"));
        if (locals.has(def)) return def.name;
        if (!def.unitOnly || def.owner.inline.length || group.has(def.name) || ["Match","Variant"].includes(def.name))
          throw new SyntaxError("未支援的列舉欄位 "+path.join("::"));
        const id=rustPath(def.owner,def.name);
        const output=target(def.owner.file).replace(/\.ts$/,"."+def.name+".enum.ts");
        const spec=enumPaths.request(resolve(file),id,output,()=>projectUnit(def,def.enumBody!,id));
        if (imports.has(def.name) && imports.get(def.name)!==spec)
          throw new SyntaxError("列舉欄位名稱衝突 "+def.name);
        imports.set(def.name,spec);
        return def.name;
      });
      const output=target(via.file).replace(/\.ts$/,"."+outer.name+".variants.ts");
      const spec=enumPaths.request(resolve(file),key,output,()=>render([
        'import type { Match, Variant } from "@rc2ts/compat";',
        ...[...imports].map(([id,path])=>"import type { "+id+" } from "+JSON.stringify(path)+";"),
      ]));
      for (const def of locals.keys()) tupleProviders.set(def,spec);
      runtimeCompatUsers.add(resolve(file));
      return pattern;
    };
    resolveItems.recordVariant=(name,variant,nested)=>{
      const item=lookup(scopeAt(nested),name,new Set());
      return !!item && !item.variant && item.def.layout==="tuple" && !!item.def.recordVariants?.has(variant);
    };
    function recordParams(item:Resolved,name:string) {
      const def=item.def;
      if (def.expansion || def.owner.crate.sourceRoot!==root) return;
      if (def.layout==="tuple" && !def.choice && def.parameters && (def.parameters.length || def.payloadRegions)) {
        const ts=load(item.via.file,"type-only");
        if(ts===undefined)return;
        const provider=verifiedProvider(item,ts,name);
        const args=(def.payloadRegions??[]).map(id=>"$"+id).concat(def.parameters);
        const header="export type "+def.name+"<"+args.join(", ")+"> = ";
        if(!hasExport(provider,def,load)||!recordHeader(provider,header))
          throw new BindingConflict("無法確認泛型列舉 "+name);
        return {regions:def.lifetimes??0,types:def.parameters.length};
      }
      if (!def.recordRegions) return;
      const ts=load(item.via.file,"type-only");
      if (ts===undefined) return;
      const provider=verifiedProvider(item,ts,name);
      const types=def.parameters??[];
      const params=def.recordRegions.map(id=>"$"+id);
      if (!recordParameters(provider,def)) throw new BindingConflict("無法確認結構生命週期 "+name);
      return {regions:params.length,types:types.length};
    }
    resolveItems.regionType=(name,nested,regions,args,binding)=>{
      const scope=scopeAt(nested);
      const use=binding ?? scope.uses.find(u=>!u.glob && u.local===name);
      let item=use ? imported(scope,use) : lookup(scope,name,new Set());
      if (!item) return false;
      const generic=item.def.layout==="tuple" && !item.def.choice && (item.def.payloadRegions || item.def.parameters?.length);
      if (!generic && !item.def.lifetimes) return false;
      if (!generic && !regions.length && !item.def.recordRegions) return false;
      if (item.def.owner.crate.sourceRoot!==root) return standardCrate(item.def.owner.crate) || packageRoots.has(item.def.owner.crate.sourceRoot);
      const def=item.def;
      // lookup rebinds a glob to its consumer. Check the actual export chain.
      if (!use && item.via===scope && def.owner!==scope) {
        const source=globMember(scope,name,scope.uses.filter(u=>u.glob));
        if (!source || source.def!==def) return false;
        item=source;
      }
      if(generic){
        const shape=recordParams(item,name);
        if(shape)return shape;
      }
      if (def.aliasHeader && def.parameters?.length && def.vis==="pub" && item.via===def.owner &&
          recordHeader(load(def.owner.file) ?? "",def.aliasHeader)) return true;
      // A projected module has a TS output, but its type declarations
      // still carry the original Rust lifetime slots before type arguments.
      if (item.via!==def.owner && projectableType(def)) {
        const ts=load(item.via.file,"type-only");
        if (ts && projectedTypes(ts)) return true;
      }
      if (def.recordRegions && !def.expansion) {
        return recordParams(item,name)??!!regions.length;
      }
      return item.def.kind==="trait" || (["type","struct","enum"].includes(item.def.kind) &&
        (item.def.expansion!==undefined || load(item.via.file)===undefined));
    };
    resolveItems.enumLayout=(name,nested,signature,uses)=>{
      const scope=scopeAt(nested);
      const use=(uses ?? scope.uses).find(u=>!u.glob && u.local===name);
      // lookup() rebinds an import to the consumer. Inspect the original
      // provider so a previous output or the active cycle isn't a source.
      const item=use ? imported(scope,use) : lookup(scope,name,new Set());
      // Without a runtime provider, an erased declaration is already the
      // value type. Variant<typeof E> requires the constructor object.
      if ((item?.def.layout==="tuple" || (signature && item?.def.layout==="payload")) && !item.def.expandedEnum &&
          !(aliases && managed && item.def.owner.file!==scope.file && (scalarEnum(item.def) || indexEnum(item.def))) &&
          (item.via.file===scope.file || load(item.via.file)===undefined) &&
          (item.via.file===item.def.owner.file || load(item.def.owner.file)===undefined)) return;
      if ((item?.def.layout==="tuple" || signature && item?.def.layout==="payload") &&
          !item.variant && item.def.owner.file!==scope.file && !item.def.expandedEnum &&
          (dataAlias(load(item.def.owner.file),item.def)||variantAlias(load(item.def.owner.file),item.def))) return;
      return item?.variant ? undefined : item?.def.enumMethods?"methods":item?.def.layout;
    };
    if (aliases && managed) resolveItems.enumPattern=(path,uses)=>{
      const scope=scopeAt([]);
      // A translated excerpt may omit imports present in the indexed file.
      // Resolve bare glob names only against the globs being emitted.
      const explicit=uses.some(u=>!u.glob && u.local===path[0]);
      const item=explicit ? imported(scope,{path,local:path.at(-1)!,glob:false,vis:""},[uses]) :
        globMember(scope,path[0],uses.filter(u=>u.glob && !u.vis));
      if (!item || item.variant || !visible(item,scope) || item.def.owner===scope ||
          item.def.owner.crate.sourceRoot!==root) return;
      if (item.def.unitOnly && item.def.variants) return {constructor:undefined,members:new Set(item.def.variants)};
      if (load(item.def.owner.file)!==undefined) return;
      return typedMacro(item.def);
    };
    resolveItems.unitMember=(binding,id)=>{
      const owner=scopeAt([]),item=imported(owner,binding);
      if (!item || item.variant || !visible(item,owner)) return false;
      const def=item.def;
      if (def.unitOnly) return !!def.variants?.includes(id);
      return !!(scalarEnum(def) && tupleMembers(def.enumBody!,optionalScalars)?.some(m=>m.name===id && !m.path));
    };
    if (aliases && managed) resolveItems.dispatchVariants=(binding,debug)=>{
      const scope=scopeAt([]),ref=imported(scope,binding);
      if (ref && !ref.variant && visible(ref,scope) && ref.def.unitOnly && (!debug || ref.def.deriveDebug))
        return ref.def.variants;
    };
    if (aliases && managed) resolveItems.discriminant=(name,member,nested,uses,frames)=>{
      const scope=scopeAt(nested),binding=uses.find(u=>!u.glob && u.local===name);
      const item=blockBinding(scope,{path:[name],local:name,vis:"",glob:false},frames,new Map(),true) ??
        (binding && imported(scope,binding));
      if (!item || item.variant || !visible(item,scope) || atomicBinding(item)) return;
      const {def}=item;
      if (!def.unitOnly || !def.enumBody || !externalEnum(item,false)) return;
      return numericEnum(def.name,def.enumBody,rustPath(def.owner,def.name)).discriminants.get(member);
    };
    resolveItems.unitVariants=(name,nested,use,globs)=>{
      const qualified=qualifiedUnits.get(name);
      if (qualified && !use) return qualified.variants;
      const scope=scopeAt(nested);
      let item=use ? imported(scope,use) : undefined;
      if (use?.glob && name.includes(".") && (!qualified || item?.def!==qualified || !visible(item,scope))) return;
      if (!use && globs) {
        item=globMember(scope,name,globs);
      } else if (!use) item=lookup(scope,name,new Set());
      if (item && !item.variant && item.def.unitOnly) return item.def.variants;
    };
    resolveItems.unitPattern=(name,parts,nested,frames)=>{
      const scope=scopeAt(nested);
      const expected=qualifiedUnits.has(name) ? undefined : lookup(scope,name,new Set());
      const definition=qualifiedUnits.get(name) ?? expected?.def;
      if (!definition?.unitOnly || expected?.variant) return;
      if (parts.length>2) {
        const found=follow(scope,parts);
        if (found?.def===definition && visible(found,scope)) return found.variant;
        return;
      }
      const use:Use={path:parts,local:"",vis:"",glob:false};
      const base=blockBinding(scope,use,frames,new Map(),parts.length>1) ??
        lookup(scope,parts[0],new Set(),parts.length>1);
      if (!base) return;
      const found=parts.length===1 ? base : member(base,parts[1],new Set());
      if (found?.def===definition && visible(found,scope)) return found.variant;
    };
    if(crate)resolveItems.visibilityLimit=(vis,nested)=>{ancestor(scopeAt(nested),vis);};
    if(joined&&directOwner?.fragments){
      const parts=directOwner.fragments;
      resolveItems.joinedParts=()=>parts.map(part=>({
        spec:modulePath(dest,target(part)),current:part===resolve(file),load:()=>load(part)
      }));
    }
    if(crate)resolveItems.binaryRoot=crate.entry===resolve(file) &&
      (builds.has(crate.entry) || crate.target==="standalone" || (!crate.target && !!crate.binary));
    resolveItems.cfg = crate?.cfg ?? flags;
    if(crate&&units.has(crate.entry))resolveItems.testChildUses=name=>{
      const unit=units.get(crate.entry)!;
      indexTarget(unit);
      const parent=scopes.get(scopeKey(unit,resolve(file)));
      const def=parent?.names.get(name);
      if(!parent||!def||def.kind!=="fn"||def.owner!==parent)return false;
      for(const mod of parent.modules){
        const sub=parent.children.get(mod.name);
        if(!sub||sub.file===parent.file)continue;
        for(const use of sub.uses){
          const local=use.glob?name:use.local;
          if(!sub.references.has(local))continue;
          const ref=lookup(sub,local,new Set());
          if(ref?.def===def&&!ref.variant&&visible(ref,sub))return true;
        }
      }
      return false;
    };
    if(crate&&crate.sourceRoot===root&&aliases&&managed&&!dynamic&&!aliasScope)
      resolveItems.includePeer=(consumer,required)=>{
        // Only a single active enclosing module can supply an implicit
        // local. An inactive include, reused source or a second candidate
        // in another namespace must not pick a provider by filename.
        const contexts:Scope[]=[];
        visitTarget(crate,s=>{
          const def=s.names.get(consumer);
          if(def&&def.kind==="fn"&&includedOrigins.get(def)===resolve(file))contexts.push(s);
        });
        const [scope]=contexts;
        if(contexts.length!==1||!scope||scope.inline.length||scope.file===resolve(file))return;
        let provider:string|undefined;
        for(const [name,kind] of required){
          const def=scope.names.get(name);
          if(!def||def.kind!==kind||def.owner!==scope||!def.vis)return;
          const origin=includedOrigins.get(def);
          if(!origin||origin===resolve(file)||provider&&origin!==provider)return;
          provider=origin;
        }
        if(!provider||owner(provider)!==crate)return;
        const ts=load(provider);
        if(!ts)return;
        const source=readFileSync(provider,"utf8");
        return {scope:recordScope(scope),source,ts,spec:modulePath(dest,target(provider))};
      };
    resolveItems.include = tokens => includes(resolve(file),tokens,resolveItems.cfg!,false);
    return resolveItems;
  }

  // Several sysroot crates live under one library root. Key declarations
  // by the defining crate, including when std reexports core through alloc.
  function standardCrate(crate:Crate) {
    return sysroot.get(crate.name)===crate;
  }

  function explicitPrelude(from:Scope) {
    const prelude=from.crate.explicitPrelude;
    if (prelude && !from.noImplicitPrelude)
      return follow(prelude.scope,prelude.path,new Set(),false,true);
  }

  function valuePrelude(scope:Scope) {
    if (scope.crate.explicitPrelude) return explicitPrelude(scope);
    const origin=scope.typePrelude ?? "std";
    if (origin && sysroot.has(origin)) return follow(scope,["",origin,"prelude","rust_"+scope.crate.edition]);
  }

  // This fallback belongs to ordinary paths, never to use declarations.
  function preludeItem(from:Scope,name:string) {
    if (!/^\w+$/.test(name) || from.noImplicitPrelude || from.uses.some(u=>!u.glob && u.local===name)) return;
    if (from.crate.explicitPrelude) {
      const prelude=explicitPrelude(from);
      const item=prelude && member(prelude,name,new Set());
      return item && visible(item,from) ? item : undefined;
    }
    if (from.typePrelude===false) return;
    const origin=from.typePrelude ?? "std",lib=sysroot.get(origin);
    if (!lib) return;
    const item=follow(from,["",origin,"prelude","rust_"+from.crate.edition,name]);
    if (item && item.vis==="pub" && item.via.crate===lib && standardCrate(item.def.owner.crate)) return item;
  }

  // An extension trait may be defined in a crate other than the type
  // or the caller. Follow imports to those crates, including renamed globs.
  function valueTraits(from:Scope,name:string,frames:Use[][]) {
    const cache=new Map<Use,BlockSources>();
    const named=(id:string)=>frames.length
      ? imported(from,{path:[id],local:id,vis:"",glob:false},frames,cache,true)
      : lookup(from,id,new Set());
    const seen=new Set<Scope>(),traits=new Set<SymbolDef>();
    // A glob forwards each anonymous trait independently. There is no name
    // to look up, so keep the actual importing edges for visibility checks.
    const consumers=new Map<Scope,{scope:Scope;vis:Visibility}[]>();
    const anonymous:{scope:Scope;item:Resolved}[]=[];
    function consider(def:SymbolDef,id:string) {
      if (!def.traitValues?.has(name)) return;
      const binding=named(id) ?? preludeItem(from,id);
      if (binding?.def===def && visible(binding,from)) traits.add(def);
    }
    function collect(scope:Scope) {
      if (seen.has(scope)) return;
      seen.add(scope);
      for (const def of scope.names.values()) consider(def,def.name);
      imports(scope,scope.uses,[]);
    }
    function glob(source:Scope,scope:Scope,vis:Visibility) {
      const targets=consumers.get(source) ?? [];
      targets.push({scope,vis});
      consumers.set(source,targets);
      collect(source);
    }
    function imports(scope:Scope,uses:Use[],blocks:Use[][]) {
      for (const u of uses) {
        if (scope!==from && !visible({via:scope,vis:u.vis},from)) continue;
        const item=imported(scope,u,blocks,cache);
        if (!item || !visible(item,scope)) continue;
        if (u.glob) {
          if (item.def.module) glob(item.def.module,scope,u.vis);
        } else if (u.local==="_") {
          if (item.def.traitValues?.has(name)) anonymous.push({scope,item:rebind(scope,"_",u.vis,item)});
        } else consider(item.def,u.local);
      }
    }
    for (let i=0;i<frames.length;i++) imports(from,frames[i],frames.slice(i));
    collect(from);
    const edition=valuePrelude(from);
    if (from.crate.explicitPrelude && edition?.def.module) glob(edition.def.module,from,"");
    for (const {scope,item} of anonymous) {
      // Stop cycles, but revisit a module if another glob widens the binding.
      const reached=new Map([[scope,item]]);
      const pending=[scope];
      while (pending.length) {
        const source=pending.pop()!;
        if (source===from) { traits.add(item.def); break; }
        const binding=reached.get(source)!;
        for (const {scope:target,vis} of consumers.get(source) ?? []) {
          if (!visible(binding,target)) continue;
          const next=globBinding(target,"_",vis,binding),prior=reached.get(target);
          if (prior && !widerBinding(prior,next)) continue;
          reached.set(target,next);
          pending.push(target);
        }
      }
    }
    if (edition?.def.module) for (const id of globNames(edition)) {
      // Macro-only reexports can hide private modules of the same name.
      // Probe the type namespace before checking the actual binding.
      let candidate:Resolved|undefined;
      try { candidate=lookup(edition.def.module,id,new Set(),true); }
      catch (error) {
        if (error instanceof SyntaxError && error.message.startsWith("項目不可見 ")) continue;
        throw error;
      }
      if (candidate?.def.kind==="trait") consider(candidate.def,id);
    }
    return {traits,includes:(def:SymbolDef)=>traits.has(def) ||
      (!named(def.name) && preludeItem(from,def.name)?.def===def)};
  }

  // Each impl header uses the prelude of its defining module. An alias
  // in the calling crate must not change either side of that impl.
  function headerType(scope:Scope,path:string[]) {
    return receiverType(scope,path) ?? (path.length===1 ? preludeItem(scope,path[0]) : undefined);
  }

  function implTrait(scope:Scope,path:string[],frames?:Use[][]) {
    const item=frames?.length ?
      imported(scope,{path,local:path.at(-1)!,vis:"",glob:false},frames,new Map(),true)
        ?? (path.length===1 ? preludeItem(scope,path[0]) : undefined) :
      headerType(scope,path);
    if (item?.def.kind==="trait" && !item.variant && visible(item,scope)) return item.def;
  }

  function traitScopes(def:SymbolDef) {
    return def.owner.crate.sourceRoot===root ? implIndex(def.owner.crate).traitScopes : [def.owner];
  }

  function blanketValue(def:SymbolDef,trait:SymbolDef,name:string) {
    for (const owner of traitScopes(trait)) for (const rule of owner.blankets ?? []) {
      if (rule.values.get(name)!==trait.traitValues?.get(name) || implTrait(owner,rule.trait)!==trait) continue;
      if (!rule.bound) return true;
      const bound=implTrait(owner,rule.bound);
      if (!bound) continue;
      if (rule.inverse) {
        // The inverse's reflexive impl witnesses the trait family. The
        // actual destination type still depends on the calling expression.
        if (traitScopes(bound).some(scope=>scope.blankets?.some(b=>
            b.reflexive && implTrait(scope,b.trait)===bound))) return true;
      } else {
        for (const scope of traitScopes(def)) {
          for (const impl of scope.namedImpls ?? []) {
            if (impl.parameterizedTrait) continue;
            const target=headerType(scope,impl.receiver);
            if (target?.def===def && !target.variant && visible(target,scope) && implTrait(scope,impl.trait)===bound) return true;
          }
        }
      }
    }
    return false;
  }

  // A built-in derive in core shares the defining module and name of
  // its trait. Resolve the macro separately: a custom derive may shadow
  // it even when the trait itself remains visible.
  function derivedTrait(def:SymbolDef,trait:SymbolDef) {
    const builtin=trait.companionMacro;
    if (!def.derivePaths || !builtin?.builtinMacro || trait.owner.crate!==sysroot.get("core")) return false;
    const scope=def.owner;
    return def.derivePaths.some(path=>{
      if (path.length===1 && scope.localMacros.has(path[0])) return false;
      const direct=macroPath(scope,path,new Set());
      if (direct || path.length!==1) return direct?.def===builtin;
      if (scope.noImplicitPrelude || path[0]!==trait.name) return false;
      const prelude=valuePrelude(scope);
      const item=prelude?.def.module && lookup(prelude.def.module,path[0],new Set(),"macro");
      return item?.def===builtin && visible(item,scope);
    });
  }

  function traitConflict(def:SymbolDef,name:string,path:string) {
    const kind=def.traitValues?.get(name)==="const" ? "關聯常數" : "方法";
    return new SyntaxError("trait "+kind+"不明確 "+path);
  }

  function traitValue(from:Scope,receiver:Resolved,name:string,frames:Use[][]) {
    const {def}=receiver;
    if (receiver.variant || !["struct","enum"].includes(def.kind)) return;
    const available=valueTraits(from,name,frames);
    // An external trait can supply both the impl and the method body
    // in its own module, separate from the receiver's definition.
    const scopes=new Set<Scope>([def.owner]);
    const crates=new Set<Crate>();
    const inherited=[...available.traits].some(trait=>trait.providedValues?.has(name));
    for (const symbol of [def,...available.traits]) {
      if (symbol.owner.crate.sourceRoot===root) {
        crates.add(symbol.owner.crate);
        if (inherited) for (const scope of traitScopes(symbol)) scopes.add(scope);
      } else scopes.add(symbol.owner);
    }
    const entries=[...crates].flatMap(crate=>implIndex(crate).traits.get(name) ?? []);
    for (const scope of scopes) {
      for (const impl of scope.namedImpls ?? []) {
        if (impl.values.has(name)) {
          if (!crates.has(scope.crate)) entries.push({scope,impl});
        } else if (inherited) entries.push({scope,impl});
      }
    }
    const local=def.localImpls;
    if (local) for (const impl of local.items)
      if (impl.receiver.length===1 && impl.receiver[0]===def.name && (impl.values.has(name) || inherited))
        entries.push({scope:def.owner,impl});
    let found:Resolved|undefined,provider:SymbolDef|undefined;
    for (const {scope,impl} of entries) {
      // Resolve a local impl header in its defining block, even when a
      // nested use shadows the trait name at the method call.
      const frame=local?.items.includes(impl) ? frames.indexOf(local.frame) : -1;
      if (frame<0) {
        const target=headerType(scope,impl.receiver);
        if (target?.def!==def || target.variant || !visible(target,scope)) continue;
      }
      const trait=frame<0 ? headerType(scope,impl.trait) :
        imported(scope,{path:impl.trait,local:impl.trait.at(-1)!,vis:"",glob:false},frames.slice(frame),new Map(),true)
          ?? (impl.trait.length===1 ? preludeItem(scope,impl.trait[0]) : undefined);
      if (!trait || !visible(trait,scope) || !available.includes(trait.def)) continue;
      const kind=impl.values.get(name);
      if (kind ? trait.def.traitValues?.get(name)!==kind : !trait.def.providedValues?.has(name)) continue;
      if (scope.crate!==def.owner.crate && scope.crate!==trait.def.owner.crate) continue;
      const conditional=!kind || impl.conditional || impl.defaults.has(name);
      if (provider && (provider!==trait.def || (!conditional && !found?.def.traitDeclaration)))
        throw traitConflict(provider,name,def.name+"::"+name);
      provider=trait.def;
      found=conditional || found ? traitDeclaration(provider,name) :
        reference({name,kind:kind!,owner:scope,vis:"pub"});
    }
    for (const trait of available.traits) {
      if (provider===trait || !(derivedTrait(def,trait) || blanketValue(def,trait,name))) continue;
      if (provider) throw traitConflict(provider,name,def.name+"::"+name);
      provider=trait;
      found=traitDeclaration(trait,name);
    }
    return found;
  }

  function generatedOrigin(def:SymbolDef) {
    return {generated:def.generated,generatedFile:def.generatedFile,published:def.published};
  }
  function traitDeclaration(def:SymbolDef,name:string) {
    return reference({name,kind:def.traitValues!.get(name)!,owner:def.owner,vis:"pub",traitDeclaration:def.name,...generatedOrigin(def)});
  }

  // Resolve a literal $crate path in a sysroot macro from its defining crate.
  function resolveSysrootPath(name:string,segments:string[],namespace?:"macro"){
    const crate=sysroot.get(name);
    if(!crate || !segments.length)return;
    const from=rootScope(crate),path=["crate",...segments.map(identifierName)];
    const resolved=namespace==="macro"?macroPath(from,path,new Set()):follow(from,path);
    if(!resolved || resolved.def.external || resolved.def.inferred)return;
    const {def}=resolved;
    return {...pathResult(resolved),canonical:rustPath(def.owner,def.name)};
  }

  function resolvePath(file: string, path: string[], namespace?:"macro") {
    return resolveInScope(locate(resolve(file)),path.map(identifierName),namespace);
  }

  function resolvePathAt(file:string,offset:number) {
    const from=locate(resolve(file));
    const position=positionedPath(readFileSync(resolve(file),"utf8"),offset,from.crate.cfg);
    if(!position) return;
    const {context}=position;
    if(!context?.attribute && !context?.macroCall && !context?.typePosition) {
      const argument=position.argument();
      if(argument && position.prefix) return resolveImportArgument(from,argument.call,argument.index,true);
      const resolved=argument && resolvePatternArgument(from,argument.call,argument.index);
      if(resolved) return resolved.item;
    }
    if(context) return resolveContext(from,context);
  }

  // A single source token can be emitted in multiple different blocks.
  // Only identify it if all pattern uses agree on the same declaration.
  function resolvePatternArgument(base:Scope,call:NonNullable<ReturnType<typeof tokenPathContext>>,index:number) {
    const scope=contextScope(base,call);
    if(!scope || !call.invocation) return;
    const root=invocationDefinition(base,scope,call);
    // A wrapper can capture just an ident and insert it into a pattern
    // such as Kind::$name before handing the path to another macro.
    if(!root || !invocationRules(root).some(r=>r.pattern.includes("pat") || r.pattern.includes("pat_param") ||
        r.expansion.some((s,i)=>s==="!" && identifierToken(r.expansion[i-1]) &&
          ["(","[","{"].includes(r.expansion[i+1])))) return;
    const input=call.invocation.args.slice();
    const query:ArgumentQuery={original:input[index],matches:[]};
    input[index]=argumentMarker;
    const result=invocationImports(scope,root,input,call.frames,{query,textual:textualHelpers(base,scope,call)});
    if(!query.matches.length) return;
    const first=query.matches[0];
    const same=first && !result.unresolved.length &&
      query.matches.every(item=>item?.def===first.def && item.variant===first.variant);
    return {item:same ? pathResult(first) : undefined};
  }

  // These are conditional on the selected arm. Keep them separate from
  // the resolved imports of the caller until actual arguments are known.
  const blockModuleIds=new Map<string,number>();
  function moduleConsumer(scope:Scope,macro:string,rule:number,use:Pick<RuleUse,"modules"|"blockModule">) {
    let consumer=scope;
    if(use.modules?.length) {
      for(const [i,name] of use.modules.entries()) {
        // A module declared inside a macro block has the caller as
        // its parent, but is not a child accessible by module path.
        if(!i && use.blockModule) {
          const key=JSON.stringify([macro,rule,use.blockModule]);
          let id=blockModuleIds.get(key);
          if(id===undefined) blockModuleIds.set(key,id=blockModuleIds.size);
          consumer=scopeFor(scope.file,scope.crate,join(scope.dir,name),scope,
            [...scope.inline,"#macro"+id,name],use.blockModule);
          continue;
        }
        expandDeclarations(consumer,new Set());
        const sub=child(consumer,name);
        if(!sub) throw new SyntaxError("無法定位巨集產生的模組 "+name);
        consumer=sub;
      }
    }
    return consumer;
  }

  function importRows(scope:Scope,macro:string,rule:number,uses:RuleUse[],outer:Use[][]=[],useFrames?:Map<RuleUse,Use[][]>) {
    type Entry={macro:string;rule:number;path:string[];local:string;glob:boolean;modules?:string[];
      provider?:string;kind?:string;error?:string};
    const result:Entry[]=[];
    for(const use of uses) {
      const row:Entry={macro,rule,path:use.ordinary ? use.path : ["$crate",...use.path.slice(1)],local:use.local,glob:use.glob};
      try {
        if(use.modules) row.modules=use.modules;
        const consumer=moduleConsumer(scope,macro,rule,use);
        const frames=use.ordinary ? [...(useFrames?.get(use) ?? []),...(consumer===scope ? outer : [])] : [];
        const target=checkedImport(consumer,use,frames);
        if(target && !target.def.inferred) {
          row.provider=pathResult(target).file;
          row.kind=target.def.kind;
        }
      } catch(e) {
        if (!(e instanceof SyntaxError)) throw e;
        row.error=e.message;
      }
      result.push(row);
    }
    return result;
  }

  function invocationRules(def:SymbolDef) {
    if(def.macroRules?.length) return def.macroRules;
    // Named macro items store their rules on the declaring module.
    // An empty macro_rules definition must not pick up a namesake.
    return def.expressionRules ?? def.invocationOnlyRules ?? def.macroRules ?? def.owner.rules.get(def.name) ?? [];
  }

  function ruleImports(scope:Scope,root:SymbolDef) {
    const result:ReturnType<typeof importRows>=[];
    const pending=new Set([root]);
    for (const def of pending) {
      const origin=macroOrigin(def.owner.crate,scope.crate);
      const macro=rustPath(def.owner,def.name);
      for(const [i,rule] of invocationRules(def).entries()) {
        const {uses,helpers}=definingCrateImports(rule,origin,scope.crate.cfg);
        result.push(...importRows(scope,macro,i+1,uses));
        for(const path of helpers) {
          const next=macroPath(scope,path,new Set());
          if(next?.def.kind==="macro" && !next.def.builtinMacro) pending.add(next.def);
        }
      }
    }
    return result;
  }

  function invocationDefinition(base:Scope,from:Scope,context:NonNullable<ReturnType<typeof tokenPathContext>>,textualOnly=false):SymbolDef|undefined {
    const {path,frames}=context;
    const name=path.at(-1)!;
    // A #[macro_use] module exports its textual macros only after the
    // declaration. A later local macro_rules shadows earlier modules.
    const preceding=context.preceding;
    if(path.length===1 && preceding) for(let i=preceding.length-1;i>=0;i--) {
      const entry=preceding[i];
      let owner=from;
      for(let depth=context.modules.length;depth>entry.depth;depth--) owner=owner.parent!;
      const def=owner.macroUseModules?.get(entry.name)?.localMacros.get(name);
      if(def) return def;
    }
    if (context.textual!==undefined) {
      let owner=from;
      for (let depth=context.modules.length;depth>context.textual;depth--) owner=owner.parent!;
      const body=context.invocation?.body;
      return {owner,name,kind:"macro",vis:"",macroRules:body && importRules(body,true)};
    }
    if (path.length===1) {
      const inherited=inheritedMacro(base,name);
      if(inherited)return inherited;
    }
    if(textualOnly) return;
    return scopedMacro(from,path,frames) ??
      (path.length===1 ? preludeMacro(from,name,!from.noImplicitPrelude) : undefined);
  }

  // Inspect the dependency definition once, without resolving conditional
  // imports against a hypothetical caller. The chosen arm is checked later
  // at each real invocation, including aliases and textual shadowing.
  const externalImports=new WeakMap<SymbolDef,boolean>();
  function importsFromDependency(def:SymbolDef|undefined) {
    if(!def || def.kind!=="macro" || def.owner.crate.sourceRoot===root) return false;
    const cached=externalImports.get(def);
    if(cached!==undefined) return cached;
    const pending=new Set([def]);
    for(const item of pending) for(const rule of invocationRules(item)) {
      const body=rule.expansion;
      if(body.includes("use")) {
        externalImports.set(def,true);
        return true;
      }
      for(let i=0;i<body.length;i++) {
        const call=definingHelper(body,i,"crate");
        if(!call) continue;
        const helper=macroPath(item.owner,call.path,new Set())?.def;
        // A public reexport can move the next helper into a different
        // dependency. The next $crate then belongs to that definition.
        if(helper?.kind==="macro" && !helper.builtinMacro) pending.add(helper);
      }
    }
    externalImports.set(def,false);
    return false;
  }

  function importMacroKind(file:string,path:string[],offset?:number) {
    const source=resolve(file),base=locate(source);
    let def:SymbolDef|undefined;
    if(offset===undefined) def=macroPath(base,path,new Set())?.def;
    else {
      const context=pathContext(readFileSync(source,"utf8"),offset,base.crate.cfg,true);
      if(!context?.invocation) return;
      const from=contextScope(base,context);
      if(from) def=invocationDefinition(base,from,context);
    }
    if(def?.proc?.delegate && !def.proc.attribute) {
      const info=procInfo(def);
      if(info?.callback?.imports.length || info?.sections[0]?.output.includes("use") || info?.expand?.imports)
        return "procedural";
    }
    if(importsFromDependency(def)) return "dependency";
  }

  function externalImportMacro(file:string,path:string[],offset?:number) {
    return importMacroKind(file,path,offset)==="dependency";
  }

  function resolveMacroInvocationImportsAt(file:string,offset:number,
    {externalOnly=false,args}:{externalOnly?:boolean;args?:string[]}={}) {
    const source=resolve(file),base=locate(source);
    const context=pathContext(readFileSync(source,"utf8"),offset,base.crate.cfg,true);
    if(!context?.invocation) return;
    if(args) {
      // Probe a different argument list in the same lexical environment.
      // A bare callback must be looked up again under its new spelling.
      const invocation=context.invocation;
      const callback=args.length===2 && pathIdentifier(args[0]) && args[1]==="!" ?
        invocation.textualAt(identifierName(args[0])) : undefined;
      return invocationAtContext(base,{...context,invocation:{...invocation,args,callback}},externalOnly);
    }
    return invocationAtContext(base,context,externalOnly);
  }

  function invocationAtContext(base:Scope,context:NonNullable<ReturnType<typeof tokenPathContext>>,externalOnly=false) {
    if(!context.invocation) return;
    const scope=contextScope(base,context);
    if(!scope) return;
    const root=invocationDefinition(base,scope,context);
    if(root?.kind!=="macro" || externalOnly && !importsFromDependency(root)) return;
    const {args,callback}=context.invocation;
    const receiver=root.callback && args.length===2 && args[1]==="!" ?
      invocationDefinition(base,scope,{...context,path:[identifierName(args[0])],textual:callback?.depth,
        preceding:callback?.preceding,invocation:{...context.invocation,body:callback?.body}}) : undefined;
    const textual=textualHelpers(base,scope,context);
    return invocationImports(scope,root,args,context.frames,{receiver,textual});
  }

  function textualHelpers(base:Scope,scope:Scope,context:NonNullable<ReturnType<typeof tokenPathContext>>) {
    const bindings=new Map<string,SymbolDef|undefined>();
    const invocation=context.invocation!;
    return (name:string)=>{
      if(!bindings.has(name)) {
        const local=invocation.textualAt(name);
        const def=invocationDefinition(base,scope,{...context,path:[name],textual:local.depth,
          preceding:local.preceding,invocation:{...invocation,body:local.body}},true);
        bindings.set(name,def);
      }
      return bindings.get(name);
    };
  }

  // Concrete arguments can select a different arm on each recursive call.
  // Keep the definition-site marker distinct from a caller-supplied crate.
  function resolveMacroInvocationImports(file:string,path:string[],args:string[]) {
    const scope=locate(resolve(file)),root=macroPath(scope,path.map(identifierName),new Set());
    if(root?.def.kind!=="macro") return;
    const receiver=root.def.callback && args.length===2 && args[1]==="!" ?
      scope.localMacros.get(identifierName(args[0])) ?? macroPath(scope,[identifierName(args[0])],new Set())?.def : undefined;
    return invocationImports(scope,root.def,args,[],{receiver});
  }

  type ArgumentQuery={original:string;matches:(Resolved|undefined)[];
    directives?:ReturnType<typeof resolveDirective>[];inFunction?:boolean;prefix?:boolean};
  // Match the complete source arm, never just the macro spelling. If
  // two definitions are indistinguishable, leave the source offset unknown.
  const armOffsets=new Map<string,number[]|undefined>();
  function ruleOffsets(file:string,name:string,rule:Rule) {
    const key=JSON.stringify([file,name,rule]);
    if(armOffsets.has(key)) return armOffsets.get(key);
    const offsets:number[]=[],raw=rustTokens(readFileSync(file,"utf8"),false,offsets);
    const starts:number[]=[];
    for(let i=0;i<raw.length;i++) {
      if(raw[i]!=="macro_rules" || raw[i+1]!=="!" || identifierName(raw[i+2])!==name) continue;
      const end=groupEnd(raw,i+3);
      for(let j=i+4;j<end-1;) {
        if(!["(","[","{"].includes(raw[j])) break;
        const arrow=groupEnd(raw,j);
        if(raw[arrow]!=="=>" || !["(","[","{"].includes(raw[arrow+1])) break;
        const after=groupEnd(raw,arrow+1);
        if(arrow-j-2===rule.pattern.length && after-arrow-3===rule.expansion.length &&
           rule.pattern.every((s,k)=>s===raw[j+1+k]) && rule.expansion.every((s,k)=>s===raw[arrow+2+k]))
          starts.push(arrow+2);
        j=after+Number([";",","].includes(raw[after]));
      }
    }
    const result=starts.length===1 ? offsets.slice(starts[0],starts[0]+rule.expansion.length) : undefined;
    armOffsets.set(key,result);
    return result;
  }

  function invocationImports(scope:Scope,root:SymbolDef,args:string[],outer:Use[][]=[],
    {query,receiver,expression,textual,attribute}:{attribute?:NonNullable<ReturnType<typeof attributeInputContext>>;query?:ArgumentQuery;receiver?:SymbolDef;expression?:string[];textual?:(name:string)=>SymbolDef|undefined}={}) {
    const recursiveCalls:{file:string;offset?:number;macro:string;rule:number}[]=[];
    type Position={tokenIndex:number;provider?:string;traitDeclaration?:string};
    const emitted:{macro:string;rule:number;count:number;tokens:string[];positions:Position[]}[]=[];
    const original=query?.original ?? expression?.[0];
    const patterns:{macro:string;rule:number;path:string[];provider?:string;enumName?:string;variant?:string;error?:string}[]=[];
    const imports:ReturnType<typeof importRows>=[];
    const selected:{macro:string;rule:number}[]=[];
    const unresolved=new Set<string>();
    const byScope=new WeakMap<Scope,Set<string>>(),active=new Set<string>();
    const caller=scope;
    function visit(def:SymbolDef,input:string[],depth:number,frames=outer,scope=caller,modules:string[]=[],retained=true) {
      const macro=rustPath(def.owner,def.name);
      const invocation=JSON.stringify([def.owner.file,macro,input]);
      // Two identical calls can resolve a path through different block
      // aliases. Cycle detection still ignores frames added by recursion.
      // Repeated modules (e.g. one per rustc query) have independent
      // bindings and should not consume one another's expansion budget.
      let seen=byScope.get(scope);
      if(!seen) byScope.set(scope,seen=new Set());
      const key=JSON.stringify([invocation,retained,frames.map(f=>f.map(u=>[u.path,u.local,u.glob,u.selfImport]))]);
      if(active.has(invocation)) { unresolved.add(macro); return; }
      if(seen.has(key)) return;
      if(depth>=128 || seen.size>=4096) { unresolved.add(macro); return; }
      seen.add(key);
      const rules=invocationRules(def);
      const origin=macroOrigin(def.owner.crate,scope.crate);
      const captures:{name:string;start:number;length:number}[]=[];
      const choice=selectImportRule(rules,input,origin==="crate" ? "$crate" : origin,
        (name,start,length)=>captures.push({name,start,length}),original,true);
      if(!choice) { unresolved.add(macro); return; }
      selected.push({macro,rule:choice.rule});
      if(expression) {
        const output=emittedArgument(choice.tokens,expression,scope.crate.cfg);
        if(output) {
          const positions=output.positions.map((tokenIndex):Position=>{
            const site={tokenIndex};
            if(!attribute || !retained || modules.length || !retainsFunctionScope(output.tokens,tokenIndex,expression[0])) return site;
            const {fn,path,owner,ownerFrames}=attribute.context;
            const t=[...fn,"{",...output.tokens,"}"];
            const at=tokenPathContext(t,fn.length+1+tokenIndex);
            if(!at?.valueCall || at.modules.length || at.path.join("::")!==path.join("::") ||
              at.types.some(type=>type.name===path[0]) ||
              [...at.frames,...frames.slice(0,frames.length-outer.length)].some(f=>f.some(u=>u.local===path[0]))) return site;
            const item=resolveContext(scope,{...at,owner,ownerFrames,frames:[...at.frames,...frames]});
            if(item?.kind!=="fn" || !item.traitDeclaration || item.inferred) return site;
            return {...site,provider:item.file,traitDeclaration:item.traitDeclaration};
          });
          emitted.push({macro,rule:choice.rule,count:positions.length,tokens:output.tokens,positions});
        }
      }
      const {uses,calls,useFrames,tokens}=definingCrateImports({pattern:[],expansion:choice.tokens},origin,scope.crate.cfg,true,original,choice.recursive);
      if(!query) for(const row of importRows(scope,macro,choice.rule,uses,frames,useFrames)) {
        if(modules.length) row.modules=[...modules,...(row.modules ?? [])];
        imports.push(row);
      }
      if (query?.directives && choice.tokens.includes(argumentMarker)) {
        // A block expression retains the enclosing function scope. Give
        // the context parser that boundary so it collects generated aliases.
        const emitted=configure(choice.tokens,scope.crate.cfg,true,true);
        const body=query.inFunction ? ["fn","_","(",")","{",...emitted,"}"] : emitted;
        const positions:number[]=[];
        for(let i=0;i<body.length;i++) if(body[i]===argumentMarker) {
          body[i]=query.original;
          positions.push(i);
        }
        for(const at of positions) {
          const context=tokenImportContext(body,at,query.prefix);
          if(!context) continue;
          if(!context.modules.length) context.frames.push(...frames);
          query.directives.push(resolveDirective(scope,context));
        }
      }
      const p=rules[choice.rule-1].pattern;
      const output=original ? choice.tokens.map(t=>t===argumentMarker ? original : t) : choice.tokens;
      const inherited=frames.length>outer.length;
      if(uses.length || inherited) for(const {name,start,length} of captures) {
        if(!p.some((s,i)=>s==="$" && p[i+1]===name && p[i+2]===":" && ["pat","pat_param"].includes(p[i+3]))) continue;
        const site=expandedPatternPaths(output,start,length,scope.crate.cfg,inherited);
        if(!site) continue;
        for(const [i,path] of site.paths.entries()) {
          if(query && choice.tokens[site.leaves[i]]!==argumentMarker) continue;
          const row={macro,rule:choice.rule,path};
          try {
            const item=imported(scope,{path,local:path[0],vis:"",glob:false},[...site.frames,...frames]);
            if(item?.variant && visible(item,scope) && !item.def.inferred) {
              query?.matches.push(item);
              patterns.push({...row,provider:pathResult(item).file,enumName:item.def.name,variant:item.variant});
            } else {
              query?.matches.push(undefined);
              patterns.push(row);
            }
          } catch(e) {
            if(query || !(e instanceof SyntaxError)) throw e;
            patterns.push({...row,error:e.message});
          }
        }
      }
      active.add(invocation);
      for(const call of calls) {
        if(query && !call.args.includes(argumentMarker)) continue;
        let consumer:Scope;
        try { consumer=moduleConsumer(scope,macro,choice.rule,call); }
        catch(e) {
          if(!(e instanceof SyntaxError)) throw e;
          unresolved.add((call.path ?? [call.name]).join("::"));
          continue;
        }
        const keep=retained && (!expression || !call.args.includes(argumentMarker) || retainsFunctionScope(tokens,call.bang,expression[0]));
        const nested=call.modules ? [...modules,...call.modules] : modules;
        const inner=[...call.frames.filter(f=>f.length),...(consumer===scope ? frames : [])];
        if(call.recursive!==undefined) {
          const name=identifierName(call.name);
          let helper=call.path ? scopedMacro(consumer,call.path,inner) : textual?.(name);
          if(call.path && !helper) {
            unresolved.add(call.path.join("::"));
            continue;
          }
          if(!helper) {
            // Resolve imported helpers in the expansion's lexical scope.
            // Do not turn unrelated built-ins into dependency failures.
            const binds=(u:Use)=>!u.selfImport && !u.extern && (u.local===name || u.glob);
            if(!inner.some(f=>f.some(binds)) && !consumer.uses.some(binds)) continue;
            helper=scopedMacro(consumer,[name],inner);
          }
          if(!helper || helper.kind!=="macro" || !invocationRules(helper).length) continue;
          const file=def.owner.file;
          const offset=ruleOffsets(file,def.name,rules[choice.rule-1])?.[call.recursive];
          recursiveCalls.push({file,offset,macro,rule:choice.rule});
          visit(helper,call.args,depth+1,inner,consumer,nested,keep);
          continue;
        }
        const path=call.path ?? [call.origin,call.name];
        const helper=scopedMacro(consumer,path,inner);
        // Built-ins have no Rust transcriber. Their input is opaque.
        if(helper?.builtinMacro) continue;
        if(helper?.kind==="macro")
          visit(helper,call.args,depth+1,inner,consumer,nested,keep);
        else unresolved.add(path.join("::"));
      }
      active.delete(invocation);
    }
    const producer=root.callback && rustPath(root.owner,root.name);
    if(root.proc?.delegate && !root.proc.attribute && !outer.length && !query && !expression) {
      // Only use an indexed item expansion with identical input. A proc
      // macro has no numbered declarative arm, so reserve rule zero.
      expandDeclarations(scope,new Set());
      const call=quoteCalls.get(scope)?.find(c=>c.macro===root && !c.frames &&
        c.args.length===args.length && c.args.every((token,i)=>token===args[i]));
      const macro=rustPath(root.owner,root.name);
      if(call) {
        const origin=macroOrigin(root.owner.crate,scope.crate);
        const {uses,useFrames}=definingCrateImports({pattern:[],expansion:call.tokens},origin,scope.crate.cfg,true);
        imports.push(...importRows(scope,macro,0,uses,outer,useFrames));
      } else unresolved.add(macro);
    } else if(!producer) visit(root,args,0);
    else if(root.callbackArgs && receiver?.kind==="macro") visit(receiver,root.callbackArgs,0);
    else unresolved.add(producer);
    return {selected,imports,patterns,...(recursiveCalls.length && {recursiveCalls}),unresolved:[...unresolved],...(producer && {producer}),...(expression && {emitted})};
  }

  function resolveMacroRuleImports(file:string,path:string[]) {
    const scope=locate(resolve(file)),macro=macroPath(scope,path.map(identifierName),new Set());
    if(macro) return ruleImports(scope,macro.def);
  }

  function resolveAttributeInputAt(file:string,offset:number) {
    const source=resolve(file),base=locate(source);
    const input=attributeInputContext(readFileSync(source,"utf8"),offset,base.crate.cfg);
    if (!input) return;
    const {macro,context}=input,scope=contextScope(base,macro);
    if (!scope || !parameterBounds(context.path[0],context.owner,context.fn)) return;
    const def=scopedMacro(scope,macro.path,macro.frames) ??
      (macro.path.length===1 ? preludeMacro(scope,macro.path[0],true) : undefined);
    if (!def?.proc?.attribute) return;
    const candidate=resolveContext(base,context);
    if (candidate?.kind!=="fn" || !candidate.traitDeclaration) return;
    const field=input.field;
    const modules=new Map<string,{file:string;tokens:string[];typeOwner:(path:string[])=>string|undefined}>();
    const route=field && attributeFieldRoute(parts=>{
      const key=parts.join("::");
      if (modules.has(key)) return modules.get(key);
      let current=def.owner;
      for (const name of parts) {
        const sub=child(current,name);
        if (!sub || sub.inline.length || sub.crate!==def.owner.crate) return;
        current=sub;
      }
      if (current.inline.length) return;
      const file=current.file;
      const result={file,tokens:configure(rustTokens(readFileSync(file,"utf8")),current.crate.cfg,true),
        typeOwner:(path:string[])=>headerType(current,path)?.def.owner.file};
      modules.set(key,result);
      return result;
    },def.name,field,context.fn,input.ordinary,input.tail);
    const sink=route && macroPath(scope,route.path,new Set());
    let replay:ReturnType<typeof invocationImports>|undefined;
    if(input.ordinary && route?.replayArgs && field && sink?.def.kind==="macro" && !sink.def.inferred && !sink.def.external) {
      const args=route.replayArgs.slice();
      const start=args.length-field.expression.length;
      if(start>=0 && field.expression.every((token,i)=>args[start+i]===token)) {
        args[start]=argumentMarker;
        replay=invocationImports(scope,sink.def,args,macro.frames,{expression:field.expression,attribute:input});
      }
    }
    const forwarding=route && sink?.def.kind==="macro" && !sink.def.derive && !sink.def.proc?.attribute &&
      !sink.def.external && !sink.def.inferred ?
        {...field,...route,replay,consumer:pathResult(sink),ruleImports:ruleImports(scope,sink.def),
          candidateRule:route.shape && attributeRule(route.shape,invocationRules(sink.def))} : undefined;
    return {attribute:pathResult(reference(def)),fn:context.fn[1],path:context.path,candidate,forwarding};
  }

  // A synstructure method's literal parameters are bound by the generated
  // method or impl. Do not inherit the proc macro handler's own imports.
  function deriveProjection(t:string[],at:number) {
    if (!pathIdentifier(t[at]) || t[at+1]!=="::" || t[at-1]==="#" || t[at-1]==="::") return;
    const handler=deriveImplQuote(t,at);
    if (!handler) return;
    for (let i=0;i<at;i++) {
      if (t[i]!=="quote" || t[i+1]!=="!" || t[i+2]!=="{") continue;
      const end=groupEnd(t,i+2);
      if (end<=at) { i=end-1; continue; }
      const body=t.slice(i+3,end-1);
      // synstructure's gen_impl template prefixes each impl with "gen".
      for (let j=0;j<body.length;j++) {
        if (body[j]==="gen" && body[j+1]==="impl") body[j]=";";
        if (["(","{","["].includes(body[j])) j=groupEnd(body,j)-1;
      }
      const context=tokenPathContext(body,at-i-3);
      if (!context?.fn || context.path.length!==2 || context.fn.includes("#") ||
          context.owner?.includes("#") || !parameterBounds(context.path[0],context.owner,context.fn)?.length) return;
      return {handler,context};
    }
  }

  // Derive field templates use the registered handler and the caller's
  // active fields. Other quote expansions are verified by token replay.
  function resolveQuotePathsAt(file:string,offset:number,caller?:string) {
    const source=resolve(file),offsets:number[]=[],raw=rustTokens(readFileSync(source,"utf8"),false,offsets);
    let pos=offsets.indexOf(offset);
    if (raw[pos]==="::" || raw[pos]==="#" && importKeyword(raw,pos)!==undefined) pos++;
    const first=raw[pos],marker="\0quote";
    const results:{macro:string;caller:string;inline:string[];invocation:number;occurrence:number;
      target:string;targetKind:string;receiver?:string;parameter?:string;item?:ReturnType<typeof resolveContext>|ReturnType<typeof resolveDirective>;error?:string}[]=[];
    function visitCallers(visit:(scope:Scope)=>void) {
      if (caller) visit(locate(resolve(caller)));
      else for (const crate of [...owners.values(),...builds.values(),...testRoots]) {
        if (crate.sourceRoot===root && !inactiveCfg.has(crate.cfg) && existsSync(crate.entry)) visitTarget(crate,visit);
      }
    }
    const qualified=qualifiedMember(raw,pos);
    const absolute=raw[pos-1]==="::";
    const inImport=importKeyword(raw,pos)!==undefined;
    if (absolute && !inImport && !leadingSeparator(raw,pos-1)) return results;
    const handler=qualified && deriveImplQuote(raw,pos);
    const projection=!absolute && !qualified && deriveProjection(raw,pos);
    const parsed=qualified && raw[pos-3]==="parse_quote";
    if (handler || projection || parsed || absolute && absoluteDeriveQuote(raw,pos)) {
      raw[pos]=marker;
      const active=configure(raw,locate(source).crate.cfg,true,true);
      const at=active.indexOf(marker);
      if (at<0) return results;
      active[at]=first;
      const parameters=parsed && deriveParameterQuote(active,at);
      const direct=absolute ? absoluteDeriveQuote(active,at) : undefined;
      const projected=projection && deriveProjection(active,at);
      const quote=direct ?? (projected ? {mode:"impl",path:projected.context.path,handlers:deriveHandlers(active,projected.handler)} :
        parameters && qualified ? {mode:"parameters",path:qualified.trait,handlers:parameters.handlers} :
        handler && qualified ? {mode:"impl",path:[...qualified.trait,qualified.name],handlers:deriveHandlers(active,handler)} : undefined);
      if (!quote) return results;
      const excluded=parameters ? parameters.excluded : direct?.excludedParameter;
      const matches=new Map<SymbolDef,boolean>();
      const collectDerives=(scope:Scope)=>{
        expandDeclarations(scope,new Set());
        let invocation=0;
        for (const def of scope.names.values()) {
          const input=def.deriveInput;
          if (!input || (direct?.accepts && !direct.accepts(input.variants)) || (excluded===undefined && quote.mode!=="impl" && !input.fields) || (quote.mode==="single" && input.variants!==1) ||
              (quote.mode==="multiple" && input.variants<2)) continue;
          for (const path of input.paths) {
            const id=invocation++;
            if (path.length===1 && scope.localMacros.has(path[0])) continue;
            const macro=macroPath(scope,path,new Set())?.def;
            if (!macro?.deriveHandler) continue;
            if (!matches.has(macro)) {
              const handler=follow(macro.owner,macro.deriveHandler,new Set())?.def;
              matches.set(macro,!!handler && handler.kind==="fn" && handler.owner.file===source &&
                quote.handlers.has(handler.name));
            }
            if (!matches.get(macro)) continue;
            let item:ReturnType<typeof resolveContext>,error:string|undefined;
            try {
              item=projected ? resolveContext(scope,projected.context) :
                qualified ? qualifiedDeclaration(scope,qualified.trait,qualified.name,[]) : resolveInScope(scope,quote.path);
              if (!direct?.literal && !item?.traitDeclaration) item=undefined;
            } catch (e) {
              if (!(e instanceof SyntaxError)) throw e;
              error=e.message;
            }
            const ordinary=direct?.parameters?.(input.parameterFields) ??
              (excluded!==undefined ? input.typeParams.filter(id=>id!==excluded) : undefined);
            const count=direct?.exclude ? input.fields-(input.attributes.get(direct.exclude) ?? 0) :
              direct?.reference!==undefined ? (direct.reference ? input.references : input.fields-input.references) :
              ordinary?.length ?? (quote.mode==="impl" ? 1 : input.fields);
            for (let occurrence=0;occurrence<count;occurrence++) {
              results.push({macro:macro.owner.crate.name+"::"+macro.name,caller:scope.file,inline:scope.inline,
                target:scope.crate.entry,targetKind:scope.crate.target ?? "primary",receiver:def.name,
                invocation:id,occurrence,...(ordinary ? {parameter:ordinary[occurrence]} : {}),item,error});
            }
          }
        }
      };
      visitCallers(collectDerives);
      return results;
    }
    if (pos<0 || first!=="<" && !pathIdentifier(first) && !(inImport && first==="*")) return results;
    if (!raw.some((t,i)=>i<pos && t==="quote" && raw[i+1]==="!" && raw[i+2]==="{" &&
        i+2<pos && pos<groupEnd(raw,i+2))) return results;
    // Keep the interpolation key intact. Bracket its emitted tokens so
    // the same key in a different directive cannot supply this position.
    const interpolated=inImport && raw[pos-1]==="#",stop=marker+"End";
    if (interpolated) {
      raw.splice(pos+1,0,stop);
      raw.splice(pos-1,0,marker);
    } else raw[pos]=marker;
    const replay=new Map<SymbolDef,((args:string[])=>string[]|undefined)|undefined>();
    const calls:{scope:Scope;call:QuoteCall;invocation:number}[]=[];
    function collect(scope:Scope) {
      expandDeclarations(scope,new Set());
      expandBlockCalls(scope);
      quoteCalls.get(scope)?.forEach((call,invocation)=>calls.push({scope,call,invocation}));
    }
    visitCallers(collect);
    for (const {scope,call:{macro,args,tokens,frames},invocation} of calls) {
      if (!replay.has(macro)) {
        const delegate=macro.proc?.delegate;
        const body=delegate && child(macro.owner,delegate.module);
        if (delegate && body?.file===source) {
          const marked=configure(raw,body.crate.cfg,true);
          const expand=quoteExpander(marked,delegate.fn);
          const sections=procSections(marked,delegate.fn);
          const callback=procCallback(marked,delegate.fn);
          replay.set(macro,input=>tryTemplate(()=>expand?.(input) ?? symbolTokens(marked,sections,input,macroEnv)
            ?? callback?.imports));
        } else replay.set(macro,undefined);
      }
      const output=replay.get(macro)?.(args);
      if (!output?.includes(marker)) continue;
      const restored=interpolated ? output.filter(t=>t!==marker && t!==stop) : output.map(t=>t===marker ? first : t);
      if (restored.length!==tokens.length || restored.some((t,i)=>t!==tokens[i])) continue;
      const body:string[]=[],positions:number[]=[];
      let inside=false;
      for (const token of configure(output,scope.crate.cfg,true,true)) {
        if (interpolated && token===marker) { inside=true; continue; }
        if (interpolated && token===stop) { inside=false; continue; }
        if (token===marker || inside && (pathIdentifier(token) || token==="*")) positions.push(body.length);
        body.push(token===marker ? first : token);
      }
      if (inside) continue;
      for (const [occurrence,at] of positions.entries()) {
        const directive=tokenImportContext(body,at) ?? tokenImportContext(body,at,true);
        if (interpolated && !directive) continue;
        const context=directive ?? tokenPathContext(body,at);
        if (context && frames && !context.modules.length) {
          context.frames.push(...frames);
          context.ownerFrames.push(...frames);
        }
        const site={macro:macro.owner.crate.name+"::"+macro.name,caller:scope.file,inline:scope.inline,
          target:scope.crate.entry,targetKind:scope.crate.target ?? "primary",invocation,occurrence,receiver:context?.owner && selfType(context.owner)?.join("::")};
        try {
          results.push({...site,item:directive ? resolveDirective(scope,directive) : context && resolveContext(scope,context)});
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error;
          results.push({...site,error:error.message});
        }
      }
    }
    return results;
  }

  function resolveMacroPathsAt(file:string,offset:number,caller?:string,includeInvocation=false) {
    const from=locate(resolve(file));
    const source=readFileSync(resolve(file),"utf8");
    type Site={macro:string;callOffset?:number;occurrence:number;context:MacroContext;
      caller?:string;producer?:string;invocation?:number;receiver?:string;scope:Scope};
    const requested=caller && resolve(caller);
    const contexts:Site[]=requested && requested!==from.file ? [] :
      macroPathContexts(source,offset,from.crate.cfg,includeInvocation).map(site=>({...site,scope:from}));
    const template=callbackTemplate(source,offset,from.crate.cfg,includeInvocation);
    const local=template && from.localMacros.get(template.macro);
    const rules=template && (template.named ? from.rules.get(template.macro) : template.derive ? local?.deriveRules : local?.macroRules);
    const targets=new Set([requested ? locate(requested).crate : from.crate]);
    const exported=template && (template.derive || template.directive || template.forwarded || template.absolute) && from.localMacros.get(template.macro)?.vis==="pub";
    if ((template?.named || exported) && !requested) {
      // Reexports can hide the defining crate from the caller's manifest.
      // Walk reverse dependency edges, then match by actual rule identity.
      const dependents=new Map<Crate,Set<Crate>>();
      for (const crate of owners.values()) {
        if (crate.sourceRoot!==root || inactiveCfg.has(crate.cfg)) continue;
        const link=(dep:Crate|undefined)=>{
          if (!dep || dep===crate) return;
          const clients=dependents.get(dep) ?? new Set<Crate>();
          clients.add(crate);
          dependents.set(dep,clients);
        };
        for (const dir of crate.dependencies.values()) link(owners.get(dir));
        // Backends can import compiler crates through the sysroot without
        // a manifest edge. Use active extern declarations and retain the
        // original crate name when the caller introduces a local alias.
        if (!existsSync(crate.entry)) continue;
        try {
          const scope=rootScope(crate);
          for(const u of scope.uses) if(u.extern) {
            const name=u.path.at(-1)!;
            if(!crate.dependencies.has(name)) link(crates.get(name));
          }
        } catch(error) {
          if(!(error instanceof SyntaxError)) throw error;
        }
      }
      for (const dep of targets) for (const client of dependents.get(dep) ?? []) targets.add(client);
    }
    if (template && rules) for (const target of targets) {
      if (!callbackTargets.has(target)) {
        visitTarget(target,scope=>expandDeclarations(scope,new Set()));
        callbackTargets.add(target);
      }
      if (!template.derive && (template.directive || template.definingCrate || template.absolute) && !blockTargets.has(target)) {
        visitTarget(target,expandBlockCalls);
        blockTargets.add(target);
      }
      let invocation=0;
      type ReplayOptions={producer?:string;frames?:Use[][];receiver?:string;textual?:TextualMacro};
      const replay=(scope:Scope,args:string[],tokens:string[],origin:string,{producer,frames,receiver,textual}:ReplayOptions)=>{
        const paths=template.replay(args,origin,tokens,scope.crate.cfg,textual);
        for (const [occurrence,context] of paths.entries()) {
          if (context && frames) {
            context.frames.push(...frames);
            context.ownerFrames.push(...frames);
            if("argumentIndex" in context && context.original) {
              context.original.frames.push(...frames);
              context.original.ownerFrames.push(...frames);
            }
          }
          contexts.push({macro:template.macro,scope,caller:scope.file,producer,invocation,occurrence,context,...(receiver ? {receiver} : {})});
        }
        invocation++;
      };
      if (template.derive) {
        visitTarget(target,scope=>{
          if (requested && scope.file!==requested) return;
          for (const def of scope.names.values()) {
            const input=def.deriveInput;
            if (!input) continue;
            for (const path of input.paths) {
              const provider=(path.length===1 && scope.localMacros.get(path[0])) || macroPath(scope,path,new Set())?.def;
              if (provider!==local) continue;
              const origin=macroOrigin(from.crate,scope.crate);
              const tokens=expandImports(rules,input.tokens,origin);
              if (tokens) replay(scope,input.tokens,tokens,origin,{receiver:def.name});
            }
          }
        });
        continue;
      }
      for (const {scope,args,tokens,depth,origin,textual} of itemReplays.get(rules) ?? []) {
        if (scope.crate!==target || (requested && scope.file!==requested)) continue;
        // Direct calls in this file already have precise source offsets.
        if (!template.named && !depth && scope.file===from.file) continue;
        replay(scope,args,tokens,origin,{textual});
      }
      for (const {scope,callback,producer,args,tokens,frames,nested} of callbackCalls.get(from.crate) ?? []) {
        if (scope.crate!==target || (requested && scope.file!==requested) || (!template.named && !producer && scope.file===from.file && !(nested && template.directive))) continue;
        if (callback.owner!==from || callback.name!==template.macro) continue;
        replay(scope,args,tokens,macroOrigin(from.crate,scope.crate),{producer:producer?.name,frames});
      }
    }
    return contexts.map(({context,scope,...site})=>{
      try {
        const nested=context && "argumentIndex" in context;
        const pattern=nested && resolvePatternArgument(scope,context,context.argumentIndex);
        const original=nested ? context.original : context;
        const item=context && "directive" in context ? resolveDirective(scope,context) :
          pattern ? pattern.item : original && resolveContext(scope,original);
        const invocationImports=includeInvocation && original && !("directive" in original)
          ? invocationAtContext(scope,original) : undefined;
        return {...site,item,...(invocationImports && {invocationImports}),error:undefined};
      } catch (error) {
        // An ambiguous binding at one invocation does not invalidate
        // results from other callers of the same macro.
        if (!(error instanceof SyntaxError)) throw error;
        return {...site,item:undefined,invocationImports:undefined,error:error.message};
      }
    });
  }

  // Associated bindings can name a supertrait's type. Resolve each edge
  // at its declaration site and coalesce diamonds by definition identity.
  function visitTraitBounds(trait:SymbolDef,consider:(def:SymbolDef)=>void) {
    const seen=new Set<SymbolDef>();
    function visit(def:SymbolDef) {
      if (seen.has(def)) return;
      seen.add(def);
      consider(def);
      for (const path of def.supertraitPaths ?? []) {
        const parent=implTrait(def.owner,path);
        if (parent) visit(parent);
      }
    }
    visit(trait);
  }

  function associatedOwner(trait:SymbolDef,name:string) {
    let found:SymbolDef|undefined;
    visitTraitBounds(trait,def=>{
      if (!def.associatedBounds?.has(name)) return;
      if (found && found!==def) throw new SyntaxError("關聯型別不明確 "+name);
      found=def;
    });
    return found;
  }

  function typeDeclaration(trait:SymbolDef,name:string) {
    return pathResult(reference({name,kind:"type",owner:trait.owner,vis:"pub",traitDeclaration:trait.name,...generatedOrigin(trait)}));
  }

  function qualifiedDeclaration(from:Scope,path:string[],name:string,frames:Use[][],binding=false) {
    const item=imported(from,{path,local:path.at(-1)!,vis:"",glob:false},frames,new Map(),true)
      ?? (path.length===1 ? preludeItem(from,path[0]) : undefined);
    if (!item || item.variant || item.def.kind!=="trait" || !visible(item,from)) return;
    const trait=item.def;
    if (binding) {
      const parent=associatedOwner(trait,name);
      if (parent) return typeDeclaration(parent,name);
      return;
    }
    if (trait.traitValues?.has(name)) return pathResult(traitDeclaration(trait,name));
    if (trait.associatedBounds?.has(name)) return typeDeclaration(trait,name);
  }

  function contextScope(from:Scope,context:NonNullable<ReturnType<typeof pathContext>>) {
    for (const [depth,name] of context.modules.entries()) {
      const blockModule=context.blockModules?.get(depth);
      const next=blockModule ? moduleConsumer(from,"",0,{modules:[name],blockModule}) : child(from,name);
      if (!next) return;
      from=next;
    }
    for (const local of context.types)
      recordLocalType(from,local.frame,local.name,local.kind,local.variants,local.methods,local.impls);
    return from;
  }

  function resolveImportArgument(base:Scope,call:NonNullable<ReturnType<typeof tokenPathContext>>,index:number,prefix=false) {
    const scope=contextScope(base,call);
    if(!scope || !call.invocation) return;
    const root=invocationDefinition(base,scope,call);
    if(!root || !invocationRules(root).length) return;
    const input=call.invocation.args.slice();
    const directives:ReturnType<typeof resolveDirective>[]=[];
    const query:ArgumentQuery={original:input[index],matches:[],directives,inFunction:!!call.fn,prefix};
    input[index]=argumentMarker;
    const result=invocationImports(scope,root,input,call.frames,{query,textual:textualHelpers(base,scope,call)});
    const first=directives[0];
    if (!first || result.unresolved.length) return;
    // Repetition can emit the same token under unrelated aliases.
    if (directives.length===1) return first;
    const identity=JSON.stringify(first);
    if (directives.every(item=>JSON.stringify(item)===identity)) return first;
  }

  function resolveSelection(base:Scope,selected:NonNullable<ReturnType<typeof importPosition>>) {
    if (selected.context) return resolveDirective(base,selected.context);
    return resolveImportArgument(base,selected.argument.call,selected.argument.index);
  }

  function resolveFileImports(file:string) {
    const source=resolve(file),offsets:number[]=[],raw=rustTokens(readFileSync(source,"utf8"),false,offsets);
    const bindings:{offset:number;aliasOffset?:number;directive:Use;item?:ReturnType<typeof resolveDirective>;error?:string}[]=[];
    if(!raw.some((t,i)=>t==="use" || t==="extern" && raw[i+1]==="crate")) return {bindings,skipped:[] as number[]};
    const base=locate(source);
    const {rows,skipped}=fileImportContexts(raw,offsets,base.crate.cfg);
    for(const {keywordOffset,selection,...site} of rows) {
      try {
        const item=resolveSelection(base,selection);
        if(!item && selection.argument) { skipped.add(keywordOffset); continue; }
        bindings.push({...site,item});
      } catch (e) {
        if (!(e instanceof SyntaxError)) throw e;
        bindings.push({...site,error:e.message});
      }
    }
    return {bindings,skipped:[...skipped].sort((a,b)=>a-b)};
  }

  function resolveImportAt(file:string,offset:number) {
    const source=resolve(file),base=locate(source);
    const selected=importPosition(readFileSync(source,"utf8"),offset,base.crate.cfg);
    return selected && resolveSelection(base,selected);
  }

  function resolveDirective(base:Scope,context:NonNullable<ReturnType<typeof tokenImportContext>>) {
    const scope=contextScope(base,context);
    if (!scope) return;
    const {directive,frames}=context;
    const item=checkedImport(scope,directive,frames);
    if (!item) return;
    const macro=companionImport(scope,directive,item);
    const typeBinding=companionType(scope,directive,item);
    const valueBinding=companionValue(scope,directive,item);
    return {...pathResult(item),path:directive.path,local:directive.local,glob:directive.glob,
      ...(context.importPrefix && {prefix:true}),
      ...(typeBinding && {typeBinding:pathResult(typeBinding)}),
      ...(valueBinding && {valueBinding:pathResult(valueBinding)}),
      ...(macro && {macro:pathResult(macro)})};
  }

  function resolveContext(base:Scope,context:NonNullable<ReturnType<typeof pathContext>>) {
    const from=contextScope(base,context);
    if (!from) return;
    const {path,owner,fn,frames}=context;
    if ("importPrefix" in context && context.importPrefix) {
      const item=imported(from,context.directive,frames);
      return item && pathResult(item);
    }
    if (context.attribute) {
      const def=scopedMacro(from,path,frames) ??
        (path.length===1 ? preludeMacro(from,path[0],true) : undefined);
      if (def && (builtinKind(def)===context.attribute ||
          (context.attribute==="derive" ? def.derive || def.deriveRules : def.proc?.attribute)))
        return pathResult(reference(def));
      return;
    }
    if (context.macroCall) {
      const def=invocationDefinition(base,from,context);
      if(def) return pathResult(reference(def));
      return;
    }
    for (const call of context.calls) {
      const input=procInput(call.path,false,call.args);
      if (!input || input.name!==path[0]) continue;
      const outer=frames.slice(frames.indexOf(call.frame));
      const macro=scopedMacro(from,call.path,outer);
      const tokens=macro && procInfo(macro)?.expand?.(call.args);
      if (!tokens) continue;
      for (const type of expandedBlockTypes(configure(tokens,from.crate.cfg,true)))
        recordLocalType(from,call.frame,type.name,type.kind,type.variants,type.methods,type.impls);
    }
    const bounds=parameterBounds(path[0],owner,fn);
    if (context.binding) {
      if (bounds) return;
      return qualifiedDeclaration(from,path,context.binding.name,frames,true);
    }
    if (context.qualified) {
      if (bounds) return;
      return qualifiedDeclaration(from,path,context.qualified.name,frames);
    }
    // Resolve bounds on associated types in the defining trait’s scope.
    const traitSelf=path[0]==="Self" && owner?.[0]==="trait" && (path.length===2 || path.length===3);
    if (bounds || traitSelf) {
      if (path.length!==2 && path.length!==3) return;
      const name=path.at(-1)!;
      let found:SymbolDef|undefined;
      function consider(def:SymbolDef|undefined) {
        if (!def?.traitValues?.has(name)) return;
        if (found && found!==def) throw traitConflict(found,name,path.join("::"));
        found=def;
      }
      let projection:SymbolDef|undefined;
      for (const bound of bounds ?? [[owner![1]]]) {
        const trait=implTrait(from,bound,context.ownerFrames);
        if (!trait) continue;
        visitTraitBounds(trait,declared=>{
          if (path.length===2) consider(declared);
          if (!declared.associatedBounds?.has(path[1])) return;
          if (projection && projection!==declared) throw new SyntaxError("關聯型別不明確 "+path[1]);
          projection=declared;
        });
      }
      if (projection && path.length===2) return typeDeclaration(projection,name);
      const known=new Set<SymbolDef>();
      function record(def:SymbolDef) { known.add(def); consider(def); }
      if (projection) for (const bound of projection.associatedBounds!.get(path[1])!) {
        const trait=implTrait(projection.owner,bound);
        if (trait) visitTraitBounds(trait,record);
      }
      if (projection) for (const bound of projectionBounds(path[0],path[1],context.receiverArgs,owner,fn)) {
        const trait=implTrait(from,bound,context.ownerFrames);
        if (trait) visitTraitBounds(trait,record);
      }
      if (!found && known.size && projection?.sizedAssociated?.has(path[1])) {
        for (const trait of valueTraits(from,name,frames).traits) {
          for (const scope of traitScopes(trait)) for (const rule of scope.constrained ?? []) {
            if (!rule.values.has(name) || implTrait(scope,rule.trait)!==trait) continue;
            if (rule.requirements.every(path=>{
              const required=implTrait(scope,path);
              return required && known.has(required);
            })) consider(trait);
          }
        }
      }
      if (found) return pathResult(traitDeclaration(found,name));
      return;
    }
    if (path[0]!=="Self") return resolveInScope(from,path,undefined,frames,false,context);
    if (owner && context.projection) {
      if (parameterBounds(context.projection[0],owner)) return;
      return resolveInScope(from,[...context.projection,path[2]],undefined,frames,true,context);
    }
    const receiver=owner && selfType(owner);
    if (receiver) return resolveInScope(from,[...receiver,...path.slice(1)],undefined,frames,true,context);
  }

  function resolveInScope(from:Scope,path:string[],namespace?:"macro",frames:Use[][]=[],self=false,context?:ReturnType<typeof pathContext>) {
    const cache=new Map<Use,BlockSources>();
    if (!self && context?.valueFrames!==undefined) {
      // Inner use items can still shadow a local. Resolve their sources
      // against the complete frame stack, including outer module aliases.
      const inner=blockBinding(from,{path,local:path[0],vis:"",glob:false},frames,cache,false,context.valueFrames);
      if (inner) return pathResult(inner);
      // Bare identifiers in patterns can denote constants or constructors.
      const pattern=imported(from,{path,local:path[0],vis:"",glob:false},frames,cache) ?? preludeItem(from,path[0]);
      if (pattern && (pattern.variant || pattern.def.kind==="const" || pattern.def.kind==="static" ||
          pattern.def.kind==="struct" && !pattern.def.braced)) return pathResult(pattern);
      return;
    }
    function lookupPath(parts:string[],prefix=false) {
      // A use inside the method can introduce a trait, but cannot change
      // the receiver named in the enclosing impl header.
      const bindings=self ? context?.ownerFrames : frames;
      if (!bindings?.length) return follow(from,parts,new Set(),false,prefix);
      return imported(from,{path:parts,local:parts[0],vis:"",glob:false},bindings,cache,prefix);
    }
    let item = namespace==="macro" ? macroPath(from,path,new Set()) : lookupPath(path,!!context?.typePosition);
    // A single generic argument can be a const. Prefer a type if the
    // name exists in both namespaces, then check value-only imports.
    if (context?.constArgument && (!item || !hasTypeName(item))) {
      if (context.constantFrame) {
        const inner=blockBinding(from,{path,local:path[0],vis:"",glob:false},frames,cache,false,frames.indexOf(context.constantFrame));
        item=inner ?? reference({owner:from,kind:"const",name:path[0],vis:""});
      } else item=lookupPath(path);
    }
    // Tuple patterns and calls use the value namespace even if an explicit
    // type alias shadows the type supplied by a glob.
    if (item && context?.valueCall && !item.variant && (item.def.kind==="type" || item.def.braced)) {
      const value=!item.blockSelf && asValue(item);
      return value && visible(value,from) ? pathResult(value) : undefined;
    }
    if (!item && !namespace && path.length===1) item=preludeItem(from,path[0]);
    if (!item && !namespace && path.length>=2 && !(path.length===2 && path[0]==="")) {
      let receiver=lookupPath(path.slice(0,-1),true);
      if (!receiver && path.length===2) {
        receiver=preludeItem(from,path[0]);
        if (receiver?.def.kind==="enum") item=member(receiver,path[1],new Set());
      }
      // An alias can rearrange its arguments. Only use explicit shapes
      // when the receiver itself is a nominal type.
      const explicit=context?.receiverArgs && !receiver?.def.receiverPath ? {
        args:context.receiverArgs,
        lookup:(parts:string[])=>{
          if (parameterBounds(parts[0],context.owner,context.fn)) return;
          return lookupPath(parts,true) ?? (parts.length===1 ? preludeItem(from,parts[0]) : undefined);
        },
      } : undefined;
      const seen=new Set<SymbolDef>();
      while (receiver?.def.receiverPath) {
        const def=receiver.def;
        if (seen.has(def)) return;
        seen.add(def);
        receiver=receiverType(def.owner,receiver.def.receiverPath);
        if (!receiver || !visible(receiver,def.owner)) return;
      }
      if (!item && receiver) {
        const name=path.at(-1)!;
        const {def}=receiver;
        if (def.kind==="trait" && def.traitValues?.has(name))
          item=traitDeclaration(def,name);
        else {
          const mapped=context?.mapped;
          item=inherentFunction(from,receiver,name,true,explicit,mapped && !seen.size ? slot=>{
            let inferred:SymbolDef|undefined;
            function variant(tokens:string[]) {
              const expr=variantExpression(tokens);
              if (!expr) return;
              const item=lookupPath(expr.path) ?? (expr.path.length===1 ? preludeItem(from,expr.path[0]) : undefined);
              if (!item?.variant || !visible(item,from) || item.def.recordVariants?.has(item.variant)) return;
              // A bare tuple variant denotes a constructor function.
              if (!!expr.value!==!!item.def.variantParameter?.has(item.variant)) return;
              return {def:item.def,name:item.variant,value:expr.value};
            }
            for (const tokens of mapped) {
              const outer=variant(tokens);
              if (!outer || outer.def!==def) return;
              if (!outer.value) continue;
              const index=def.variantParameter?.get(outer.name);
              if (index===undefined || index<0) return;
              // Other slots can hold arbitrary expressions, e.g. Err(e)
              // in a Result<Option<T>, E> callback.
              if (index!==slot) continue;
              const inner=variant(outer.value);
              if (!inner || (inferred && inferred!==inner.def)) return;
              inferred=inner.def;
            }
            return inferred;
          } : undefined) ?? traitValue(from,receiver,name,frames);
        }
      }
    }
    if (item) return pathResult(item);
  }

  function pathResult(item:Resolved) {
    const scope = item.def.module ?? item.def.owner;
    // Keep file as the owning Rust module. The source of an included
    // declaration is separate, and may be a verified rustdoc span.
    const {generated,generatedFile,published}=item.def;
    const generatedSource=generated && (generatedFile || published) ? {
      filename:generated,
      kind:generatedFile ? "out-dir" : published?.shared ? "shared-published" : "published",
      location:generatedFile ?? published!.detail,
    } : undefined;
    return {...(generatedSource && {generatedSource}),
      ...(item.def.traitDeclaration ? {traitDeclaration:item.def.traitDeclaration} : {}),file:item.def.external ? undefined : scope.file, inline:scope.inline, name:item.def.name, kind:item.def.kind, variant:item.variant, external:item.def.external, inferred:item.def.inferred, expansion:item.def.expansion, foreign:item.def.foreign};
  }

  // Resolve imports without requiring the rest of each item to be translatable.
  function audit(trace?:AuditTrace) {
    const records:ImportRecord[]=[];
    let current:Crate;
    const seen = new Set<Scope>();
    function record(file: string, scope: string[], path: string, status: string, detail: string) {
      const target=current.target ? current.target+":"+relative(root,current.entry) : undefined;
      records.push({file:relative(root,file),scope:scope.join("::"),path,status,detail,target});
    }
    function recordBinding(scope:Scope,path:string,item:Resolved) {
      if (item.def.external) return record(scope.file,scope.inline,path,"external",item.def.external.join("::"));
      const def = item.def.module ?? item.def.owner;
      if (item.def.inferred) record(scope.file,scope.inline,path,"inferred",relative(def.crate.sourceRoot,def.file)+" ("+item.def.inferred+")");
      else if (item.def.expansion) record(scope.file,scope.inline,path,"expanded",relative(def.crate.sourceRoot,def.file)+" ("+item.def.expansion.origin+")");
      else if (item.def.published) record(scope.file,scope.inline,path,
        item.def.published.shared ? "shared-published" : "published",item.def.published.detail);
      else if (item.def.generated) record(scope.file,scope.inline,path,"dependency",def.crate.name+"/OUT_DIR/"+item.def.generated);
      else if (def.crate.sourceRoot!==root) {
        const origin=packageRoots.get(def.crate.sourceRoot) ?? "library";
        record(scope.file,scope.inline,path,"dependency",origin+"/"+relative(def.crate.sourceRoot,def.file));
      }
      else record(scope.file,scope.inline,path,"resolved",relative(root,def.file));
    }
    function visit(scope: Scope) {
      if (seen.has(scope)) return;
      seen.add(scope);
      expandDeclarations(scope,new Set());
      expandBlockCalls(scope);
      for (const [n,local] of scope.localModules.entries()) {
        local.scope??=scopeFor(scope.file,scope.crate,join(scope.dir,local.name),scope,
          [...scope.inline,"#"+n,local.name],local.body,local.textual);
        visit(local.scope);
      }
      for (const mod of scope.modules) {
        try { visit(child(scope,mod.name)!); }
        catch (e) {
          if (!(e instanceof SyntaxError)) throw e;
          record(scope.file,scope.inline,mod.name,"module-error",e.message);
        }
      }
    }
    for (const crate of [...owners.values(),...builds.values(),...testRoots]) {
      current=crate;
      if (trace?.entries && !trace.entries.has(crate.entry)) continue;
      if (crate.sourceRoot!==root || inactiveCfg.has(crate.cfg) || !existsSync(crate.entry)) continue;
      try { visit(rootScope(crate)); }
      catch (e) {
        if (!(e instanceof SyntaxError)) throw e;
        record(crate.entry,[],crate.name,"module-error",e.message);
      }
    }
    for (const scope of seen) {
      current=scope.crate;
      for (const {use:u,frames} of [...scope.uses.map(use=>({use,frames:[]})),...scope.locals]) {
        const start=records.length;
        const path = u.selfImport && u.path.length===1 && u.path[0]==="" ? "::self" :
          u.path.join("::").replace(/^\$crate:/,"") + (u.glob ? "::*" : "");
        try {
          const item=checkedImport(scope,u,frames);
          if (!item) {
            const first = u.path.find(Boolean) ?? "";
            const external = externAvailable(scope.crate,first) && !sysroot.has(first);
            record(scope.file,scope.inline,path,external ? "external" : "unresolved",external ? first : "");
            continue;
          }
          if (item.def.external) {
            record(scope.file,scope.inline,path,"external",item.def.external.join("::"));
            continue;
          }
          recordBinding(scope,path,item);
          const type=companionType(scope,u,item);
          if (type) {
            recordBinding(scope,path,type);
            records[records.length-1].namespace="type";
          }
          const value=companionValue(scope,u,item);
          if (value) {
            recordBinding(scope,path,value);
            records[records.length-1].namespace="value";
          }
          const macro=companionImport(scope,u,item);
          if (macro) {
            recordBinding(scope,path,macro);
            records[records.length-1].namespace="macro";
          }
        } catch (e) {
          if (!(e instanceof SyntaxError)) throw e;
          record(scope.file,scope.inline,path,"resolution-error",e.message);
        } finally {
          if (trace) for (let i=start;i<records.length;i++)
            trace.binding(current.entry,records[i],u,frames.length>0);
        }
      }
    }
    const active = new Set([...seen].map(s=>relative(root,s.file)));
    for (const scope of seen) for (const part of scope.crate.fragments ?? []) active.add(relative(root,part));
    for (const path of included) active.add(path);
    const outside = [...new Bun.Glob("**/*.rs").scanSync({cwd:root})].filter(file=>!active.has(file)).sort();
    return {files:active.size, scopes:seen.size, records, outside, included:[...included].sort(), targets:testRoots.map(t=>({kind:t.target,entry:relative(root,t.entry),fragments:t.fragments?.map(f=>relative(root,f))}))};
  }

  async function writePaths(outputs: ReadonlyMap<string,string>, incremental = false, active?: Set<string>) {
    if (!managed) return;
    const paths = new Map<string,string>();
    const aliases=new Map<string,ModuleAlias>();
    const disk = (file:string) => "./" + relative(out,target(file)).split(sep).join("/");
    const compatUsers=new Set<string>();
    const ffiUsers=new Set<string>();
    const cRuntimeUsers=new Set<string>();
    const linkedUsers=new Set<string>();
    const collectionUsers=new Set<string>();
    const bitSetUsers=new Set<string>();
    const flowUsers=new Set<string>();
    const hostUsers=new Set<string>();
    const tokenRuntimeUsers=new Set<string>();
    const runtimeLinks=namedRuntimes.map(r=>({...r,users:new Set<string>()}));
    const fsUsers=new Set<string>();
    const syncUsers=new Set<string>();
    const lexerUsers=new Set<string>();
    const expansionUsers=new Set<string>();
    const radixUsers=new Set<string>();
    const idxUsers=new Set<string>();
    const columnUsers=new Set<string>();
    const snapshotUsers=new Set<string>();
    const mirUsers=new Set<string>();
    const branchParserUsers=new Set<string>();
    const nicheUsers=new Set<string>();
    const intervalCompatUsers=new Set<string>();
    const displayUsers=new Set<string>();
    const sourceRuntimeUsers=new Set<string>();
    const formatAstUsers=new Set<string>();
    const deriveBuilderUsers=new Set<string>();
    const matchUsers=new Set<string>();
    const rangeUsers=new Set<string>();
    const taggedUsers=new Set<string>();
    const edgeUsers=new Set<string>();
    const wordUsers=new Set<string>();
    const sliceUsers=new Set<string>();
    const termUsers=new Set<string>();
    const argsUsers=new Set<string>();
    const synUsers=new Set<string>();
    const fallbackOwners=new Map<string,string>();
    // Older configs store one group per consumer as a single string.
    const traitGroupUsers=new Map<string,string|string[]>();
    let previousDerives:Record<string,string[]>|undefined;
    let previousPackageTypes:PackageTypeUsers|undefined;
    let previousTypes:Record<string,string[]>|undefined;
    let previousNamespaces:Record<string,EnumNamespace[]>|undefined;
    let previousEnums:Record<string,string[]>|undefined;
    let previousDependencies:Record<string,string[]>|undefined;
    const priorStars=new Set<string>();
    let prior=new Map<string,ModuleAlias>();
    if (incremental && previous) {
      const old = JSON.parse(previous.replace(/^\/\/ Generated by rc2ts\.\n/,""));
      previousDerives=old.rc2ts?.deriveUsers;
      previousPackageTypes=old.rc2ts?.packageTypeUsers;
      previousTypes=old.rc2ts?.typeUsers;
      previousNamespaces=old.rc2ts?.enumNamespaceUsers;
      previousEnums=old.rc2ts?.macroEnumUsers;
      previousDependencies=old.rc2ts?.dependencyUsers ?? old.rc2ts?.enumUsers;
      const updated = new Set([...outputs.keys()].map(disk));
      // Rebuilding the facade and its consumer can happen in separate
      // passes. Keep the group working until the last old import is gone.
      for (const [user,key] of Object.entries(old.rc2ts?.traitGroupUsers ?? {}) as [string,string|string[]][]) {
        if (!updated.has(user) && existsSync(resolve(out,user))) traitGroupUsers.set(user,key);
      }
      const liveGroups=new Set([...traitGroupUsers.values()].flat());
      const priorGroups=new Set(Object.values(old.rc2ts?.traitGroupUsers ?? {}).flat());
      for (const path of old.rc2ts?.compatUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) compatUsers.add(path);
      }
      for (const path of old.rc2ts?.flowUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) flowUsers.add(path);
      }
      for (const path of old.rc2ts?.lexerUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) lexerUsers.add(path);
      }
      for (const path of old.rc2ts?.expansionUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) expansionUsers.add(path);
      }
      for (const path of old.rc2ts?.radixUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) radixUsers.add(path);
      }
      for (const path of old.rc2ts?.idxUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) idxUsers.add(path);
      }
      for (const path of old.rc2ts?.columnUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) columnUsers.add(path);
      }
      for (const path of old.rc2ts?.snapshotUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) snapshotUsers.add(path);
      }
      for (const path of old.rc2ts?.mirUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) mirUsers.add(path);
      }
      for (const path of old.rc2ts?.branchParserUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) branchParserUsers.add(path);
      }
      for (const path of old.rc2ts?.nicheUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) nicheUsers.add(path);
      }
      for (const path of old.rc2ts?.intervalCompatUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) intervalCompatUsers.add(path);
      }
      for (const path of old.rc2ts?.displayUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) displayUsers.add(path);
      }
      for (const path of old.rc2ts?.sourceRuntimeUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) sourceRuntimeUsers.add(path);
      }
      for (const path of old.rc2ts?.formatAstUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) formatAstUsers.add(path);
      }
      for (const path of old.rc2ts?.deriveBuilderUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) deriveBuilderUsers.add(path);
      }
      for (const path of old.rc2ts?.matchUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) matchUsers.add(path);
      }
      for (const path of old.rc2ts?.rangeUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) rangeUsers.add(path);
      }
      for (const path of old.rc2ts?.taggedUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) taggedUsers.add(path);
      }
      for (const path of old.rc2ts?.edgeUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) edgeUsers.add(path);
      }
      for (const path of old.rc2ts?.wordUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) wordUsers.add(path);
      }
      for (const path of old.rc2ts?.sliceUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) sliceUsers.add(path);
      }
      for (const path of old.rc2ts?.termUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) termUsers.add(path);
      }
      for (const path of old.rc2ts?.argsUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) argsUsers.add(path);
      }
      for (const path of old.rc2ts?.synUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) synUsers.add(path);
      }
      for (const path of old.rc2ts?.hostUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) hostUsers.add(path);
      }
      for (const path of old.rc2ts?.tokenRuntimeUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) tokenRuntimeUsers.add(path);
      }
      for (const {key,users} of runtimeLinks) for (const path of old.rc2ts?.[key] ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) users.add(path);
      }
      for (const path of old.rc2ts?.fsUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) fsUsers.add(path);
      }
      for (const path of old.rc2ts?.syncUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) syncUsers.add(path);
      }
      for (const path of old.rc2ts?.linkedUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) linkedUsers.add(path);
      }
      for (const path of old.rc2ts?.collectionUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) collectionUsers.add(path);
      }
      for (const path of old.rc2ts?.bitSetUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) bitSetUsers.add(path);
      }
      for (const path of old.rc2ts?.cRuntimeUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) cRuntimeUsers.add(path);
      }
      for (const path of old.rc2ts?.ffiUsers ?? []) {
        if (!updated.has(path) && existsSync(resolve(out,path))) ffiUsers.add(path);
      }
      prior=new Map(Object.entries(old.rc2ts?.moduleAliases ?? {}) as [string,ModuleAlias][]);
      for (const [name,link] of prior) {
        if (!updated.has(link.owner) && existsSync(resolve(out,link.owner)) && existsSync(resolve(out,link.target)))
          aliases.set(name,link);
      }
      for (const [name,[path]] of Object.entries(old.compilerOptions.paths as Record<string,string[]>)) {
        if (name===compatSpecifier||name===ffiSpecifier||name===cRuntimeSpecifier||name===linkedSpecifier||name===collectionsSpecifier||name===bitSetSpecifier||name===flowSpecifier||name===hostSpecifier||name===tokenRuntimeSpecifier||namedRuntimes.some(r=>r.spec===name)||name===fsSpecifier||name===syncSpecifier||name===lexerSpecifier||name===expansionSpecifier||name===radixSpecifier||name===columnSpecifier||name===idxSpecifier||name===snapshotSpecifier||name===mirSpecifier||name===branchParserSpecifier||name===displaySpecifier||name===nicheSpecifier||name===intervalCompatSpecifier||name===sourceRuntimeSpecifier||name===formatAstSpecifier||name===deriveBuilderSpecifier||name===matchSpecifier||name===rangeSpecifier||name===taggedSpecifier||name===edgeSpecifier||name===wordSpecifier||name===sliceSpecifier||name===termSpecifier||name===synSpecifier||name===argsSpecifier) continue;
        const facade=old.rc2ts?.fallbackOwners?.[name];
        if (priorGroups.has(name)) {
          if (!liveGroups.has(name)) continue;
          const provider=facade && updated.has(facade) ? facade : path;
          if (existsSync(resolve(out,provider))) {
            paths.set(name,provider);
            if (facade && provider!==facade) fallbackOwners.set(name,facade);
          }
          continue;
        }
        if (facade && updated.has(facade)) continue;
        if (facade && !updated.has(path)) fallbackOwners.set(name,facade);
        if (name.endsWith("::")) priorStars.add(name);
        if (containsAlias(name,prior)) continue;
        // A rebuilt provider may no longer export a previously linked alias.
        // Restore its generated declaration until the new exports are known.
        if (name.startsWith("type:") && updated.has(path) && old.compilerOptions.paths[name.slice(5)]?.[0]===path) {
          const stub=path.replace(/\.ts$/,".types.d.ts");
          if (existsSync(resolve(out,stub)) && readFileSync(resolve(out,stub),"utf8").startsWith("// Generated by rc2ts.\n"))
            paths.set(name,stub);
        }
        if (!updated.has(path) && existsSync(resolve(out,path))) paths.set(name,path);
      }
    }
    const priorTypeNames=new Set(Object.values(previousTypes ?? {}).flat());
    const implementations=new Map<string,string>();
    const rebuilt=previousDependencies&&new Set([...outputs.keys()].map(disk));
    function concreteType(spec:string,file:string){
      const decl=target(file).replace(/\.ts$/,".types.d.ts");
      const oldPath=paths.get(spec);
      if (oldPath && priorTypeNames.has(spec) && resolve(out,oldPath)===decl &&
          readFileSync(decl,"utf8").startsWith("// Generated by rc2ts.\n")) paths.delete(spec);
      if(oldPath?.endsWith(".flags.ts")&&previousDependencies&&rebuilt){
        const def=locate(file).names.get(spec.slice(spec.lastIndexOf("::")+2));
        const flags=def?.flags&&rustPath(def.owner,def.name)===spec&&verifiedFlags(def);
        if(flags)releaseFlagPath(out,paths,previousDependencies,rebuilt,spec,target(file),flags.ts);
      }
      implementations.set(spec,decl);
    }
    // A public use through a private module can already have type readers.
    // Only replace the exact provider's generated declaration after both
    // the resolver and this build agree on a public type with that name.
    function forwardedType(spec:string,file:string,def?:SymbolDef){
      const ts=outputs.get(file);
      if(ts===undefined)return;
      const name=spec.slice(spec.lastIndexOf("::")+2);
      def??=locate(file).names.get(name);
      if(!def||def.name!==name||def.owner.file!==file||def.vis!=="pub"||
         !["struct","enum","type"].includes(def.kind))return;
      for(const x of ts.matchAll(/^export (?:enum|class|type|interface|declare class) (\w+)/gm)) {
        if(x[1]===name){concreteType(spec,file);return;}
      }
    }
    function add(name:string,file:string) {
      const path = disk(file);
      if (paths.has(name) && paths.get(name)!==path) throw new SyntaxError("Rust 路徑衝突 " + name);
      paths.set(name,path);
    }
    for (const [file,ts] of outputs) {
      // The module string delimits the specifier. A following semicolon
      // is optional in both the entry and its generated dependencies.
      const usesRuntime=(spec:string)=>dependencyPaths.imports(file,spec)||ts.includes(' from "'+spec+'"');
      if (usesRuntime(ffiSpecifier)) ffiUsers.add(disk(file));
      if (usesRuntime(cRuntimeSpecifier)) cRuntimeUsers.add(disk(file));
      if (usesRuntime(flowSpecifier))
        flowUsers.add(disk(file));
      if (usesRuntime(lexerSpecifier))
        lexerUsers.add(disk(file));
      if (usesRuntime(expansionSpecifier))
        expansionUsers.add(disk(file));
      if (usesRuntime(radixSpecifier))
        radixUsers.add(disk(file));
      if (usesRuntime(idxSpecifier))
        idxUsers.add(disk(file));
      if (usesRuntime(columnSpecifier))
        columnUsers.add(disk(file));
      if (usesRuntime(snapshotSpecifier))
        snapshotUsers.add(disk(file));
      if (usesRuntime(mirSpecifier))
        mirUsers.add(disk(file));
      if (usesRuntime(branchParserSpecifier))
        branchParserUsers.add(disk(file));
      if (usesRuntime(nicheSpecifier))
        nicheUsers.add(disk(file));
      if (usesRuntime(intervalCompatSpecifier))
        intervalCompatUsers.add(disk(file));
      if (usesRuntime(displaySpecifier))
        displayUsers.add(disk(file));
      if (usesRuntime(sourceRuntimeSpecifier))
        sourceRuntimeUsers.add(disk(file));
      if (usesRuntime(formatAstSpecifier))
        formatAstUsers.add(disk(file));
      if (usesRuntime(deriveBuilderSpecifier))
        deriveBuilderUsers.add(disk(file));
      if (usesRuntime(matchSpecifier))
        matchUsers.add(disk(file));
      if (usesRuntime(rangeSpecifier))
        rangeUsers.add(disk(file));
      if (usesRuntime(taggedSpecifier))
        taggedUsers.add(disk(file));
      if (usesRuntime(edgeSpecifier))
        edgeUsers.add(disk(file));
      if (usesRuntime(wordSpecifier))
        wordUsers.add(disk(file));
      if (usesRuntime(sliceSpecifier))
        sliceUsers.add(disk(file));
      if (usesRuntime(termSpecifier))
        termUsers.add(disk(file));
      if (usesRuntime(argsSpecifier))
        argsUsers.add(disk(file));
      if (usesRuntime(synSpecifier))
        synUsers.add(disk(file));
      if (usesRuntime(hostSpecifier))
        hostUsers.add(disk(file));
      if (usesRuntime(tokenRuntimeSpecifier))
        tokenRuntimeUsers.add(disk(file));
      for (const {spec,users} of runtimeLinks) {
        if (usesRuntime(spec)||typePaths.imports(file,spec)) users.add(disk(file));
      }
      if (usesRuntime(fsSpecifier))
        fsUsers.add(disk(file));
      if (usesRuntime(syncSpecifier))
        syncUsers.add(disk(file));
      if (usesRuntime(linkedSpecifier))
        linkedUsers.add(disk(file));
      if (inputCollectionUsers.has(resolve(file))||usesRuntime(collectionsSpecifier))
        collectionUsers.add(disk(file));
      if (usesRuntime(bitSetSpecifier))
        bitSetUsers.add(disk(file));
      if (runtimeCompatUsers.has(file) || enumPaths.imports(file,compatSpecifier) || usesRuntime(compatSpecifier) ||
          [...namespaceRequests.get(file) ?? []].some(r=>typeof r!=="string" && r.extra?.some(e=>e.from===compatSpecifier)))
        compatUsers.add(disk(file));
      for (const [name,{dep,via}] of moduleAliases.get(file) ?? []) {
        if (!outputs.has(dep.file) && !(incremental && existsSync(target(dep.file)))) throw new SyntaxError("缺少匯入目標 "+name);
        aliases.set(name,{owner:disk(file),base:rustPath(dep),target:disk(dep.file),via});
      }
      // Failed consumers must leave no entries behind after a batch rebuild.
      for (const [spec,dep] of requested.get(file) ?? []) {
        if (!outputs.has(dep) && !(incremental && existsSync(target(dep)))) {
          throw new SyntaxError("缺少匯入目標 " + spec);
        }
        const facade=forwardedBy.get(spec);
        if (facade) forwardedType(spec,dep);
        else if (spec.includes("::") && outputs.has(dep)) {
          // If the public module itself is built, the request points to
          // its named export, but the declaration still belongs to the child.
          const name=spec.slice(spec.lastIndexOf("::")+2);
          const ts=outputs.get(dep)!;
          if ([...ts.matchAll(/^export (?:type )?\{ ([^}]+) \}/gm)].some(m=>m[1].split(", ").some(n=>n===name||n==="type "+name))) {
            const scope=locate(dep);
            if (spec===rustPath(scope,name)) {
              const item=lookup(scope,name,new Set());
              if(item && item.via===scope && directProvider(item))
                forwardedType(spec,item.def.owner.file,item.def);
            }
          }
        }
        add(spec,dep);
        if (facade) {
          fallbackOwners.set(spec,disk(facade));
          if (spec.includes("/@")) {
            const user=disk(file),prior=traitGroupUsers.get(user);
            traitGroupUsers.set(user,prior ? [prior,spec].flat().sort() : spec);
          }
        }
      }
      const crate = owner(file);
      if (!crate || crates.get(crate.name)!==crate) continue;
      let scope: Scope;
      try { scope = locate(file); }
      catch (error) {
        // Standalone translations can be outside the active cfg/module tree.
        if (error instanceof SyntaxError) continue;
        throw error;
      }
      // A public ancestor may reexport a definition through multiple
      // private modules. Verify the exact binding at each public route.
      for (let parent=scope.parent;parent;parent=parent.parent) {
        if (outputs.has(parent.file) || (incremental && existsSync(target(parent.file))) || !publicScope(parent)) continue;
        const exports=parent.uses.filter(u=>u.vis==="pub");
        const star=exports.some(u=>u.glob);
        const named=new Set(exports.map(u=>u.local));
        for (const [name,def] of scope.names) {
          if ((!star && !named.has(name)) || def.vis!=="pub" || !hasExport(ts,def,dep=>
              outputs.get(dep) ?? (incremental && existsSync(target(dep)) ? readFileSync(target(dep),"utf8") : undefined))) continue;
          let item:Resolved|undefined;
          try { item=lookup(parent,name,new Set()); }
          catch (error) {
            if (error instanceof SyntaxError) continue;
            throw error;
          }
          if (!item || item.via!==parent || item.def!==def || !directProvider(item)) continue;
          const spec=rustPath(parent,name);
          forwardedType(spec,file,def);
          add(spec,file);
          fallbackOwners.set(spec,disk(parent.file));
        }
      }
      if (!publicScope(scope)) continue;
      // A private mod may share a name with a re-exported function.
      // Only register public module paths for independently usable outputs.
      if (scope.parent || file===crate.entry) {
        const path=rustPath(scope);
        add(path,file);
        // Retain the exact public slash import used by consumers outside
        // this incremental batch. Both paths must still name this module.
        const slash=path.replaceAll("::","/");
        if (incremental && slash!==path && priorPaths?.[slash]?.[0]===disk(file)
            && priorPaths?.[path]?.[0]===disk(file)) add(slash,file);
        if (projectedTypes(ts)) add(path.replaceAll("::","/"),file);
      }
      if (!scope.parent && priorStars.has(crate.name+"::")) add(crate.name+"::",file);
      for (const match of ts.matchAll(/^export (?:enum|class|type|function|interface|declare class|const) (\w+)/gm)) {
        const name = match[1];
        const def=scope.names.get(name);
        if (def?.vis!=="pub") continue;
        const spec=rustPath(scope,name);
        // A trait can import a type before its defining module is translated.
        // Only supersede that exact module's generated declaration, never an
        // alias, an unrelated producer or a value-only export.
        if (["struct","enum","type"].includes(def.kind) && !/^export (const|function) /.test(match[0])) {
          concreteType(spec,file);
        }
        add(spec,file);
      }
    }
    // Invalidate dependent aliases if a re-export in their chain was
    // removed or redirected by an incremental rebuild.
    if (incremental && previous && aliases.size) {
      let changed=true;
      while (changed) {
        changed=false;
        for (const [name,link] of aliases) {
          if (!link.via || !prior.has(link.via)) continue;
          const upstream=aliases.get(link.via);
          if (!upstream || upstream.base!==link.base || upstream.target!==link.target) {
            aliases.delete(name);
            changed=true;
          }
        }
      }
    }
    const deriveUsers=await derivePaths.write(paths,outputs,disk,previousDerives);
    const typeUsers=await typePaths.write(paths,outputs,disk,previousTypes,implementations);
    // A concrete tagged union supersedes a pure nominal marker at the
    // same Rust enum. Keep the declaration paths for selective rebuilds
    // and direct .input imports. A requested field or lifetime projection
    // is a different contract and must remain untouched.
    const declarationsByFile=new Map<string,string>();
    for(const spec of new Set(Object.values(typeUsers??{}).flat())){
      if(!spec.startsWith("type:"))continue;
      const id=spec.slice(5).replace(/::@input$/,""),name=id.slice(id.lastIndexOf("::")+2);
      const decl=paths.get(spec);
      // An alias can be public through a private defining module.
      // Only its re-export has a public path in that case.
      const direct=paths.get(id);
      const provider=direct??(decl?.endsWith(".types.d.ts")?decl.replace(/\.types\.d\.ts$/,".ts"):undefined);
      if(!provider||provider.endsWith(".d.ts")||!decl||!/^\w+$/.test(name))continue;
      if(decl!==provider.replace(/\.ts$/,".types.d.ts")&&decl!==provider.replace(/\.ts$/,"."+name+".input.d.ts"))continue;
      const path=resolve(root,provider.replace(/\.ts$/,".rs"));
      if(!owner(path)||!existsSync(path))continue;
      const def=locate(path).names.get(name);
      if(!def||def.vis!=="pub"||def.owner.file!==path||rustPath(def.owner,name)!==id)continue;
      const lifetimeAlias=def.kind==="type"&&def.lifetimes&&!def.parameters?.length&&def.aliasHeader&&
        decl===provider.replace(/\.ts$/,".types.d.ts");
      if(!lifetimeAlias&&(def.kind!=="enum"||!direct))continue;
      const dest=resolve(out,decl),generated="// Generated by rc2ts.\n";
      if(!existsSync(dest))continue;
      let ts=outputs.get(path);
      if(ts===undefined){
        if(!incremental||!existsSync(resolve(out,provider)))continue;
        ts=readFileSync(resolve(out,provider),"utf8");
        if(!ts.startsWith(generated))continue;
      }
      const body=declarationsByFile.get(dest)??readFileSync(dest,"utf8");
      if(!body.startsWith(generated))continue;
      // Keep the default lifetime parameters on the declaration. Its
      // underlying type must agree with the re-export, even for a caller
      // that imported it before the implementation became available.
      const args=Array.from({length:lifetimeAlias?def.lifetimes!:0},(_,i)=>"$L"+i);
      const params=args.length?"<"+args.map(x=>x+" = unknown").join(", ")+">":"";
      const head="export type "+name+params+" = ";
      const line=head+'{ readonly [$rustType]: readonly ['+[JSON.stringify(id),...args].join(", ")+'] };';
      const alias=head+'import("'+modulePath(dest,resolve(out,provider))+'").'+name+
        (args.length?"<"+args.join(", ")+">":"")+";";
      const concrete=lifetimeAlias?recordHeader(ts,def.aliasHeader!):ts.split("\n").includes("export type "+name+" = Variant<{");
      const [from,to]=concrete?[line,alias]:[alias,line];
      if(body.includes("\n"+from+"\n"))declarationsByFile.set(dest,body.replace("\n"+from+"\n","\n"+to+"\n"));
    }
    for(const [dest,text] of declarationsByFile)await Bun.write(dest,text);
    // Namespace reexports use type: keys. Once the defining module exports
    // the actual alias, both routes must describe the same type, including
    // when the consumer and provider were translated in separate passes.
    for (const spec of new Set(Object.values(typeUsers ?? {}).flat())) {
      if (!spec.startsWith("type:")) continue;
      const path=paths.get(spec.slice(5));
      if (!path || path.endsWith(".d.ts") || paths.get(spec)!==path.replace(/\.ts$/,".types.d.ts")) continue;
      const name=spec.slice(spec.lastIndexOf("::")+2);
      // Lifetime-only stubs allow omitted regions. Do not replace them with
      // a declaration that requires arguments an existing caller omitted.
      const file=resolve(root,path.replace(/\.ts$/,".rs"));
      if (!owner(file) || !existsSync(file)) continue;
      const def=locate(file).names.get(name);
      if (!def?.aliasHeader || !def.parameters?.length || def.vis!=="pub" || "type:"+rustPath(def.owner,name)!==spec) continue;
      const ts=outputs.get(file) ?? readFileSync(resolve(out,path),"utf8");
      if (recordHeader(ts,def.aliasHeader)) paths.set(spec,path);
    }
    const dependencyUsers=await dependencyPaths.write(paths,outputs,disk,previousDependencies);
    // Type-only reexports can also refer to an ordinal enum declaration.
    const macroEnumUsers=await enumPaths.write(paths,outputs,disk,previousEnums);
    // A public alias can hide the module that actually declared a unit
    // enum. Bind the opaque type to its own ordinal provider only when
    // both the declaration and the emitted discriminants agree. Restore
    // the marker if the last runtime consumer disappears.
    const ordinalDeclarations=new Map<string,string>();
    const referencedOrdinals=new Set<string>();
    for(const group of [macroEnumUsers,previousEnums])
      for(const key of Object.values(group??{}).flat())
        if(key.startsWith("enum:"))referencedOrdinals.add(key.slice(key.lastIndexOf("::")+2));
    for(const spec of new Set(Object.values(typeUsers??{}).flat())){
      if(!spec.startsWith("type:"))continue;
      const name=spec.slice(spec.lastIndexOf("::")+2),decl=paths.get(spec);
      if(!referencedOrdinals.has(name)||!decl?.endsWith(".types.d.ts")||!/^\w+$/.test(name))continue;
      const file=resolve(root,decl.replace(/\.types\.d\.ts$/,".rs"));
      if(!owner(file)||!existsSync(file))continue;
      const def=locate(file).names.get(name);
      if(!def?.unitOnly||!def.enumBody||def.vis!=="pub"||def.owner.file!==file)continue;
      const id=rustPath(def.owner,name),provider=decl.replace(/\.types\.d\.ts$/,"."+name+".enum.ts");
      const dest=resolve(out,decl);
      if(!existsSync(dest))continue;
      const body=ordinalDeclarations.get(dest)??readFileSync(dest,"utf8");
      if(!body.startsWith("// Generated by rc2ts.\n"))continue;
      const line="export type "+name+' = { readonly [$rustType]: readonly ["'+id+'"] };';
      const alias="export type { "+name+' } from "'+modulePath(dest,resolve(out,provider))+'";';
      let concrete=false;
      if(paths.get("enum:"+id)===provider&&existsSync(resolve(out,provider))){
        const module=readFileSync(resolve(out,provider),"utf8");
        concrete=module.startsWith("// Generated by rc2ts.\n")&&hasRuntimeExport(module,name)&&
          matchesNumericEnum(module,numericEnum(name,def.enumBody,id,def.deriveDefault).ts);
      }
      const [from,to]=concrete?[line,alias]:[alias,line];
      if(body.includes("\n"+from+"\n"))ordinalDeclarations.set(dest,body.replace("\n"+from+"\n","\n"+to+"\n"));
    }
    for(const [dest,text] of ordinalDeclarations)await Bun.write(dest,text);
    const packageTypeUsers=await externalTypes.write(paths,outputs,disk,previousPackageTypes,binding=>{
      // Preserve elided lifetimes at the namespace boundary. A public
      // reexport can expose an alias defined in a private Rust module.
      const {pkg,module,name,local,source}=binding;
      if (pkg!=="compiler" || !source.startsWith("type:")) return;
      // Older users can still refer to an opaque declaration after a
      // second user resolves the public tuple constructor. Unify the
      // reexports only for the generated declaration of this same owner.
      const concrete=source.slice("type:".length);
      const implementation=paths.get(concrete),declaration=paths.get(source);
      if (implementation && !implementation.endsWith(".d.ts") &&
          declaration===implementation.replace(/\.ts$/,".types.d.ts") &&
          readFileSync(resolve(out,declaration),"utf8").startsWith("// Generated by rc2ts.\n")) {
        const file=resolve(root,implementation.replace(/\.ts$/,".rs"));
        if(owner(file)&&existsSync(file)){
          const def=locate(file).names.get(name);
          if(def&&def.owner.file===file&&rustPath(def.owner,name)===concrete){
            const provider=outputs.get(file)??readFileSync(resolve(out,implementation),"utf8");
            if(verifiedTupleExports(def,provider)||verifiedSharedExports(def,provider))
              return "export type { "+name+(local===name?"":" as "+local)+" } from "+JSON.stringify(concrete)+";";
          }
        }
      }
      const spec=module.replace(/^(?:crate-)?types\//,"").replaceAll("/","::")+"::"+local;
      const path=paths.get(spec);
      if (!path || path.endsWith(".d.ts") || paths.get(source)!==path.replace(/\.ts$/,".types.d.ts")) return;
      const file=resolve(root,path.replace(/\.ts$/,".rs"));
      if (!owner(file) || !existsSync(file)) return;
      const def=locate(file).names.get(name);
      if (!def?.aliasHeader || def.parameters?.length || def.vis!=="pub" || "type:"+rustPath(def.owner,name)!==source) return;
      const ts=outputs.get(file) ?? readFileSync(resolve(out,path),"utf8");
      if (!recordHeader(ts,def.aliasHeader)) return;
      const args=Array.from({length:def.lifetimes!},(_,i)=>"$L"+i);
      return `export type ${local}<${args.map(x=>x+" = unknown").join(", ")}> = import("${spec}").${name}<${args.join(", ")}>;`;
    });
    const activeNamespaces=new Map<string,EnumNamespace[]>();
    for (const file of outputs.keys()) activeNamespaces.set(disk(file),[...namespaceRequests.get(file) ?? []]
      .sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));
    const enumNamespaceUsers=await enumNamespaces(out,paths,macroEnumUsers,activeNamespaces,previousNamespaces,dependencyUsers);
    projectAliases(paths,aliases);
    // Named runtimes can reach the same generated token and span modules
    // indirectly. Standalone consumers need those imports even when they
    // do not translate any parser modules themselves.
    const parserRuntime=lexerUsers.size || expansionUsers.size || mirUsers.size || tokenRuntimeUsers.size ||
      runtimeLinks.some(r=>r.parser&&r.users.size);
    if (compatUsers.size || parserRuntime) paths.set(compatSpecifier,"./"+relative(out,join(import.meta.dir,"compat.ts")).split(sep).join("/"));
    if (flowUsers.size || parserRuntime) paths.set(flowSpecifier,"./"+relative(out,join(import.meta.dir,"flow.ts")).split(sep).join("/"));
    if (parserRuntime) {
      if (lexerUsers.size) paths.set(lexerSpecifier,"./"+relative(out,join(import.meta.dir,"lexer-runtime.ts")).split(sep).join("/"));
      if (expansionUsers.size) paths.set(expansionSpecifier,"./"+relative(out,join(import.meta.dir,"expansion-runtime.ts")).split(sep).join("/"));
      // The parser and MIR use span tables, flow intrinsics and generated
      // derive type declarations. Standalone translation may have no local
      // derive users; keep any locally generated registration authoritative.
      const built=resolve(import.meta.dir,"../output");
      if (built!==out) {
        const registered=(await Bun.file(join(built,"tsconfig.json")).json()).compilerOptions.paths;
        for (const spec of Object.keys(registered)) {
          const registration=/^@rc2ts\/derive\/(\w+)$/.exec(spec);
          if (!registration) continue;
          const file=resolve(built,registered[spec][0]);
          if (!file.startsWith(built+sep)||!file.endsWith(".derive.d.ts")||!existsSync(file)) continue;
          const local=paths.get(spec)??"./"+relative(out,file).split(sep).join("/");
          paths.set(spec,local);
          // The linked parser can use a named crate import as well as the
          // internal derive specifier. Only follow aliases of the exact same
          // declaration file. Never replace an existing local crate.
          const crate=registration[1],alias=registered[crate];
          if (!paths.has(crate)&&alias?.length===1&&resolve(built,alias[0])===file)
            paths.set(crate,local);
        }
      }
    }
    if (radixUsers.size) paths.set(radixSpecifier,"./"+relative(out,join(import.meta.dir,"std-radix.ts")).split(sep).join("/"));
    if (idxUsers.size) paths.set(idxSpecifier,"./"+relative(out,join(import.meta.dir,"permute.ts")).split(sep).join("/"));
    if (columnUsers.size) paths.set(columnSpecifier,"./"+relative(out,join(import.meta.dir,"collection-columns.ts")).split(sep).join("/"));
    if (snapshotUsers.size) paths.set(snapshotSpecifier,"./"+relative(out,join(import.meta.dir,"snapshot.ts")).split(sep).join("/"));
    if (mirUsers.size) paths.set(mirSpecifier,"./"+relative(out,join(import.meta.dir,"mir-inputs.ts")).split(sep).join("/"));
    if (branchParserUsers.size) paths.set(branchParserSpecifier,"./"+relative(out,join(import.meta.dir,"branch-source.ts")).split(sep).join("/"));
    if (nicheUsers.size) paths.set(nicheSpecifier,"./"+relative(out,join(import.meta.dir,"niche-range.ts")).split(sep).join("/"));
    if (intervalCompatUsers.size) paths.set(intervalCompatSpecifier,"./"+relative(out,join(import.meta.dir,"compat-range.ts")).split(sep).join("/"));
    if (displayUsers.size) paths.set(displaySpecifier,"./"+relative(out,join(import.meta.dir,"host-display.ts")).split(sep).join("/"));
    if (sourceRuntimeUsers.size) paths.set(sourceRuntimeSpecifier,"./"+relative(out,join(import.meta.dir,"source.ts")).split(sep).join("/"));
    if (formatAstUsers.size) paths.set(formatAstSpecifier,"./"+relative(out,join(import.meta.dir,"format-ast.ts")).split(sep).join("/"));
    if (deriveBuilderUsers.size) paths.set(deriveBuilderSpecifier,"./"+relative(out,join(import.meta.dir,"derive-runtime.ts")).split(sep).join("/"));
    if (matchUsers.size) paths.set(matchSpecifier,"./"+relative(out,join(import.meta.dir,"collection-match.ts")).split(sep).join("/"));
    if (rangeUsers.size) paths.set(rangeSpecifier,"./"+relative(out,join(import.meta.dir,"collection-range.ts")).split(sep).join("/"));
    if (taggedUsers.size) paths.set(taggedSpecifier,"./"+relative(out,join(import.meta.dir,"tagged-map.ts")).split(sep).join("/"));
    if (edgeUsers.size) paths.set(edgeSpecifier,"./"+relative(out,join(import.meta.dir,"collection-edges.ts")).split(sep).join("/"));
    if (wordUsers.size) paths.set(wordSpecifier,"./"+relative(out,join(import.meta.dir,"collection-bits.ts")).split(sep).join("/"));
    if (sliceUsers.size) paths.set(sliceSpecifier,"./"+relative(out,join(import.meta.dir,"host-slice.ts")).split(sep).join("/"));
    if (termUsers.size) paths.set(termSpecifier,"./"+relative(out,join(import.meta.dir,"host-term.ts")).split(sep).join("/"));
    if (argsUsers.size) paths.set(argsSpecifier,"./"+relative(out,join(import.meta.dir,"host-args.ts")).split(sep).join("/"));
    if (synUsers.size) paths.set(synSpecifier,"./"+relative(out,join(import.meta.dir,"host-syn.ts")).split(sep).join("/"));
    for(const [user,specs] of Object.entries(typeUsers??{}))
      if(specs.includes("type:sysroot-std::path::PathBuf"))hostUsers.add(user);
    if (hostUsers.size) paths.set(hostSpecifier,"./"+relative(out,join(import.meta.dir,"host-api.ts")).split(sep).join("/"));
    if (tokenRuntimeUsers.size) paths.set(tokenRuntimeSpecifier,"./"+relative(out,join(import.meta.dir,"token-compat.ts")).split(sep).join("/"));
    const runtimes:Record<string,string[]>={};
    for (const {spec,entry,key,users} of runtimeLinks) if (users.size) {
      paths.set(spec,"./"+relative(out,join(import.meta.dir,entry)).split(sep).join("/"));
      runtimes[key]=[...users].sort();
    }
    if (fsUsers.size) paths.set(fsSpecifier,"./"+relative(out,join(import.meta.dir,"host-fs.ts")).split(sep).join("/"));
    if (syncUsers.size) paths.set(syncSpecifier,"./"+relative(out,join(import.meta.dir,"host-sync.ts")).split(sep).join("/"));
    if (linkedUsers.size) paths.set(linkedSpecifier,"./"+relative(out,join(import.meta.dir,"linked.ts")).split(sep).join("/"));
    if (collectionUsers.size) paths.set(collectionsSpecifier,"./"+relative(out,join(import.meta.dir,"collections.ts")).split(sep).join("/"));
    if (bitSetUsers.size) paths.set(bitSetSpecifier,"./"+relative(out,join(import.meta.dir,"bit_set.ts")).split(sep).join("/"));
    if (ffiUsers.size) paths.set(ffiSpecifier,"./"+relative(out,join(import.meta.dir,"std-ffi.ts")).split(sep).join("/"));
    if (cRuntimeUsers.size) paths.set(cRuntimeSpecifier,"./"+relative(out,join(import.meta.dir,"std-c.ts")).split(sep).join("/"));
    if (!paths.size && previous === undefined) return;
    const entries = [...paths].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,[v]]);
    const rc2ts=traitGroupUsers.size || aliases.size || compatUsers.size || ffiUsers.size || cRuntimeUsers.size || linkedUsers.size || collectionUsers.size || bitSetUsers.size || flowUsers.size || hostUsers.size || tokenRuntimeUsers.size || Object.keys(runtimes).length || fsUsers.size || syncUsers.size || lexerUsers.size || expansionUsers.size || radixUsers.size || columnUsers.size || idxUsers.size || snapshotUsers.size || mirUsers.size || branchParserUsers.size || displayUsers.size || nicheUsers.size || intervalCompatUsers.size || sourceRuntimeUsers.size || formatAstUsers.size || deriveBuilderUsers.size || matchUsers.size || rangeUsers.size || taggedUsers.size || edgeUsers.size || wordUsers.size || sliceUsers.size || termUsers.size || argsUsers.size || synUsers.size || deriveUsers || typeUsers || macroEnumUsers || dependencyUsers || fallbackOwners.size ? {
      traitGroupUsers:traitGroupUsers.size ? Object.fromEntries([...traitGroupUsers].sort(([a],[b])=>a.localeCompare(b))) : undefined,
      fallbackOwners:fallbackOwners.size ? Object.fromEntries([...fallbackOwners].sort(([a],[b])=>a.localeCompare(b))) : undefined,
      deriveUsers,typeUsers,packageTypeUsers,macroEnumUsers,enumNamespaceUsers,dependencyUsers,
      moduleAliases:aliases.size ? Object.fromEntries([...aliases].sort(([a],[b])=>a.localeCompare(b))) : undefined,
      compatUsers:compatUsers.size ? [...compatUsers].sort() : undefined,
      flowUsers:flowUsers.size ? [...flowUsers].sort() : undefined,
      lexerUsers:lexerUsers.size ? [...lexerUsers].sort() : undefined,
      expansionUsers:expansionUsers.size ? [...expansionUsers].sort() : undefined,
      radixUsers:radixUsers.size ? [...radixUsers].sort() : undefined,
      idxUsers:idxUsers.size ? [...idxUsers].sort() : undefined,
      columnUsers:columnUsers.size ? [...columnUsers].sort() : undefined,
      snapshotUsers:snapshotUsers.size ? [...snapshotUsers].sort() : undefined,
      mirUsers:mirUsers.size ? [...mirUsers].sort() : undefined,
      branchParserUsers:branchParserUsers.size ? [...branchParserUsers].sort() : undefined,
      nicheUsers:nicheUsers.size ? [...nicheUsers].sort() : undefined,
      intervalCompatUsers:intervalCompatUsers.size ? [...intervalCompatUsers].sort() : undefined,
      displayUsers:displayUsers.size ? [...displayUsers].sort() : undefined,
      sourceRuntimeUsers:sourceRuntimeUsers.size ? [...sourceRuntimeUsers].sort() : undefined,
      formatAstUsers:formatAstUsers.size ? [...formatAstUsers].sort() : undefined,
      deriveBuilderUsers:deriveBuilderUsers.size ? [...deriveBuilderUsers].sort() : undefined,
      matchUsers:matchUsers.size ? [...matchUsers].sort() : undefined,
      rangeUsers:rangeUsers.size ? [...rangeUsers].sort() : undefined,
      taggedUsers:taggedUsers.size ? [...taggedUsers].sort() : undefined,
      edgeUsers:edgeUsers.size ? [...edgeUsers].sort() : undefined,
      wordUsers:wordUsers.size ? [...wordUsers].sort() : undefined,
      sliceUsers:sliceUsers.size ? [...sliceUsers].sort() : undefined,
      termUsers:termUsers.size ? [...termUsers].sort() : undefined,
      argsUsers:argsUsers.size ? [...argsUsers].sort() : undefined,
      synUsers:synUsers.size ? [...synUsers].sort() : undefined,
      hostUsers:hostUsers.size ? [...hostUsers].sort() : undefined,
      tokenRuntimeUsers:tokenRuntimeUsers.size ? [...tokenRuntimeUsers].sort() : undefined,
      ...runtimes,
      fsUsers:fsUsers.size ? [...fsUsers].sort() : undefined,
      syncUsers:syncUsers.size ? [...syncUsers].sort() : undefined,
      linkedUsers:linkedUsers.size ? [...linkedUsers].sort() : undefined,
      collectionUsers:collectionUsers.size ? [...collectionUsers].sort() : undefined,
      bitSetUsers:bitSetUsers.size ? [...bitSetUsers].sort() : undefined,
      ffiUsers:ffiUsers.size ? [...ffiUsers].sort() : undefined,
      cRuntimeUsers:cRuntimeUsers.size ? [...cRuntimeUsers].sort() : undefined,
    } : undefined;
    const json = {$comment:marker,compilerOptions:{paths:Object.fromEntries(entries)},rc2ts};
    await Bun.write(config, JSON.stringify(json,null,2) + "\n");
    if(active)for(const path of paths.values())active.add(resolve(out,path));
  }
  function includesFile(file:string) {
    if (!selected.size) return true;
    const crate=manifestOwner(file);
    return !!crate && !inactiveCfg.has(crate.cfg);
  }
  return {target, resolver, writePaths, resolveSysrootPath, resolvePath, resolvePathAt, resolveAttributeInputAt, importMacroKind, externalImportMacro, resolveMacroRuleImports, resolveMacroInvocationImports, resolveMacroInvocationImportsAt, resolveFileImports, resolveImportAt, resolveMacroPathsAt, resolveQuotePathsAt, audit, includesFile};
}

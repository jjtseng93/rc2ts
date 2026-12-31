import {ContextReferences} from "./context-references";
import {ContextDefaults} from "./context-defaults";
import {markerBoundary} from "./marker-boundary";
import {symbolDumps} from "./symbol-dumps";
import {symbolNames} from "./symbol-names";
import {patternIterators} from "./pattern-iterators";
import {captureCollector} from "./capture-collector";
import {diagnosticCollections} from "./diagnostic-collections";
import {bodyCollector} from "./body-collector";
import {staticMismatch} from "./static-mismatch";
import {regionExplanation} from "./region-explanation";
import {lifetimeReporter} from "./lifetime-reporter";
import {positionalTests} from "./positional-tests";
import {scalarNamespace} from "./scalar-cursor";
import {positionalModule} from "./positional-module";
import {opaqueBrands} from "./ffi-brands";
import {ffiDisplay} from "./ffi-format";
import {ffiBuffers} from "./ffi-buffers";
import {ownedForeign} from "./owned-foreign";
import {foreignBuilder} from "./foreign-builder";
import {deriveBuilders} from "./derive-builders";
import {predicateEvaluation} from "./predicate-evaluation";
import {tempBuilder} from "./temp-builder";
import {profileQueries} from "./profile-queries";
import {componentQueries} from "./component-queries";
import {symbolExports} from "./symbol-exports";
import {rejectionQueries} from "./rejection-queries";
import {rejectionAliases} from "./rejection-aliases";
import {freshFolders} from "./fresh-folders";
import {regionVisitors} from "./region-visitors";
import {abiMappings} from "./abi-mappings";
import {typeTrees} from "./type-trees";
import {signatureEncoding} from "./signature-encoding";
import {graphStack} from "./graph-stack";
import {graphCycles} from "./graph-cycles";
import {graphStackTests} from "./graph-stack-tests";
import {aliasRelations} from "./alias-relations";
import {representationQuery} from "./representation-query";
import {layoutLimits} from "./layout-limits";
import {layoutInvariants} from "./layout-invariants";
import {layoutDump} from "./layout-reports";
import {abiReports} from "./abi-reports";
import {calleeFunctions} from "./callee-functions";
import {globalSection} from "./global-section";
import {regionOperations} from "./region-operations";
import {diagnosticErrors} from "./diagnostic-errors";
import {messageFields} from "./message-fields";
import {hashEncoder} from "./hash-encoder";
import {listHash} from "./hash-list";
import {hashTests} from "./hash-tests";
import {resolverOwners} from "./resolver-owners";
import {codegenAttributes} from "./codegen-attributes";
import {scopeTrees} from "./scope-trees";
import {typePatternPrint} from "./type-pattern-print";
import {remapFolders} from "./remap-folders";
import {inherentQueries} from "./coherence-queries";
import {parentTrees} from "./parent-trees";
import {guardBorrows} from "./guard-borrows";
import {canonicalProviders} from "./canonical-providers";
import {boundQueries} from "./bound-queries";
import {patternColumns} from "./pattern-columns";
import {debugScope} from "./debug-scope";
import {inlineLint} from "./inline-lint";
import {borrowLint} from "./borrow-lint";
import {delegateLint} from "./delegate-lint";
import {syntaxDerives} from "./syn-derive";
import {syntaxParsers} from "./syn-parser";
import {syntaxModel} from "./syn-model";
import {syntaxItems} from "./syn-items";
import {syntaxModelTests} from "./syn-model-tests";
import {permutationPasses} from "./permutation-passes";
import {costVisitors} from "./cost-visitors";
import {mutationLint} from "./mutation-lint";
import {boxFields} from "./box-fields";
import {localSlots} from "./codegen-locals";
import {derefPass} from "./deref-pass";
import {collectItemsPass} from "./collect-items-pass";
import {requiredValues} from "./required-values";
import {pointerBuilder} from "./pointer-builder";
import {instanceVisitor} from "./instance-visitor";
import {operandOrdering} from "./operand-ordering";
import {landingPads} from "./landing-pads";
import {counterTerms} from "./counter-terms";
import {machineCalls} from "./machine-calls";
import {constContext} from "./const-context";
import {builtinMethods} from "./builtin-methods";
import {gccSymbols} from "./gcc-symbol-methods";
import {enumDebugInfo} from "./enum-debug";
import {sliceWrappers} from "./slice-wrappers";
import {profileCallbacks} from "./profile-callbacks";
import {foreignReader} from "./foreign-reader";
import {bufferedDiagnostics} from "./buffered-diagnostics";
import {clifAddress} from "./clif-address";
import {clifDispatch} from "./clif-dispatch";
import {typeckRoot} from "./typeck-root";
import {clifConversions} from "./clif-conversions";
import {saveArtifacts} from "./save-artifacts";
import {backendDebugInfo} from "./backend-debug";
import {backendAttributes,backendCallee} from "./gcc-attr-methods";
import {valueWalk} from "./value-walk";
import {counterQuery} from "./counter-query";
import {genKill} from "./gen-kill";
import {zstRewrites} from "./zst-rewrites";
import {pointerChecks} from "./pointer-checks";
import {paramUsage} from "./param-usage";
import {switchVariants} from "./switch-variants";
import {tailCopies} from "./tail-copies";
import {allocatorBridge} from "./allocator-bridge";
import {allocationRead} from "./allocation-read";
import {machineQuery} from "./machine-query";
import {unwindPass} from "./unwind-pass";
import {ffiQueries} from "./ffi-queries";
import {dropRewrite} from "./cfg-rewrite";
import {branchRemoval} from "./prune-switch";
import {fieldRestriction} from "./field-restriction";
import {dropVisitor} from "./live-drops";
import {pruneReturnEdges} from "./return-edges";
import {dropMoves} from "./drop-moves";
import {callEdges} from "./call-edges";
import {patchAssignments} from "./patch-assignments";
import {patchBranches} from "./patch-branches";
import {patchQueue} from "./patch-queue";
import {mutableVisitorPass} from "./mut-walk";
import {cleanupPass} from "./cleanup-pass";
import {styleWriter} from "./style-writer";
import {lexerFunction,lexerMethod} from "./lexer-methods";
import {attrExpansion} from "./attr-expansion";
import {argumentFiles} from "./argument-files";
import {terminalWriter} from "./terminal-writer";
import {parserExpansion} from "./parser-expansion";
import {editionExpansion} from "./edition-expansion";
import {tableLookup} from "./table-lookup";
import {pairModule} from "./pair-module";
import {expectationTable} from "./expectation-table";
import {delayedStorage} from "./delayed-storage";
import {universeBounds} from "./universe-bounds";
import {typeWalker} from "./type-walker";
import {traitEngines} from "./trait-engine";
import {vectorRelocation} from "./vector-relocation";
import {borrowKinds} from "./borrow-kinds";
import {constVariants} from "./const-variants";
import {queryData} from "./query-data";
import {recursiveChoices} from "./recursive-choices";
import {formatRecords} from "./format-ast-fragment";
import {layoutQuery} from "./layout-query";
import {sliceRecords} from "./slice-records";
import {pointerTables} from "./pointer-tables";
import {hashedVariants} from "./hashed-variants";
import {solverCache} from "./solver-cache";
import {solverStack} from "./solver-stack";
import {trackedMap} from "./tracked-map";
import {traitPrint} from "./trait-print";
import {pairEnums} from "./pair-enums";
import {enumCells} from "./enum-cells";
import {selectionOps} from "./selection-ops";
import {typeHints} from "./type-hints";
import {autoderefSteps} from "./autoderef-steps";
import {componentCollector} from "./component-collector";
import {requiredClauses} from "./required-clauses";
import {boundClauses} from "./bound-clauses";
import {snapshotStorage,snapshotTests} from "./snapshot-storage";
import {canonicalFolders} from "./canonical-folders";
import {constantFolders} from "./constant-folders";
import {folderErasure} from "./folder-erasure";
import {inferFolders} from "./infer-folders";
import {constraintEdges} from "./constraint-edges";
import {regionRelations} from "./region-relations";
import {normalizationProvider} from "./normalization-provider";
import {queryAggregate} from "./query-aggregate";
import {visitorQuery} from "./query-visitor";
import {solveQuery} from "./query-solve";
import {debugVariants} from "./debug-variants";
import {variantConditions} from "./variant-conditions";
import {fieldDelegates} from "./field-delegates";
import {symbolEnums} from "./symbol-enums";
import {trivialImpls} from "./trivial-impls";
import {visitImpls} from "./visit-impls";
import {visitResults} from "./visit-results";
import {enumLookup} from "./enum-family";
import {resultTables} from "./result-tables";
import {variantFrom} from "./variant-from";
import {scopedContext} from "./scoped-context";
import {contextFormat} from "./context-format";
import {termQuery} from "./query-terms";
import {varianceQuery} from "./query-variance";
import {queryNotes} from "./query-notes";
import {queryChain} from "./query-chain";
import {tableQueries} from "./query-tables";
import {defaultTables} from "./default-maps";
import {unusedItems} from "./unused-items";
import {queryExpectations} from "./query-expectations";
import {lookupMethods} from "./lookup-methods";
import {lookupChecks} from "./lookup-checks";
import {pathVectors} from "./path-vectors";
import {commandAttributes} from "./command-attributes";
import {branchParser} from "./parser-branches";
import {selectParser} from "./select-parser";
import {configMacro} from "./cfg-expansion";
import {diagnosticExpansion} from "./diagnostic-expansion";
import {expansionMatch} from "./expansion-match";
import {byteDispatch} from "./byte-dispatch";
import {unwindModule} from "./unwind-module";
import {stringMatches} from "./string-match";
import {includedMatch} from "./included-match";
import {radixModule} from "./radix-module";
import {collectionView} from "./collection-view";
import {byteWrapper} from "./byte-wrapper";
import {inherentBodies} from "./inherent-module";
import {methodTables} from "./body-module";
import {memberMacros} from "./macro-members";
import {macroTranscribers} from "./macro-transcribers";
import {macroFunctions} from "./macro-functions";
import {collectionAliases} from "./collection-aliases";
import {templateModule} from "./template-module";
import {levelRecords} from "./level-records";
import {enumFamilies} from "./abi-family";
import {expressionContext} from "./expression-context";
import {attributeTable} from "./attribute-table";
import {featureGates} from "./feature-gates";
import {featureState} from "./feature-state";
import {featureLibrary} from "./feature-library";
import {libraryCollector} from "./library-collector";
import {blockLowering} from "./lowering-block";
import {contractLowering} from "./lowering-contract";
import {closureLowering} from "./lowering-closure";
import {classifyEdges} from "./classification";
import {delimiterDiagnostic} from "./delimiter-diagnostic";
import {treeRecovery} from "./tree-recovery";
import {operandAssembly} from "./operand-assembly";
import {allocatorWrappers} from "./allocator-wrappers";
import {debugWriters} from "./debug-writers";
import {debugLines} from "./debug-lines";
import {frameWriters} from "./frame-writers";
import {imageWriters} from "./image-writers";
import {unwindTables} from "./unwind-tables";
import {relocationWriter} from "./relocation-writer";
import {toolchain} from "./toolchain";
import {stableMangle} from "./stable-mangle";
import {allocatorBlocks} from "./allocator-blocks";
import {printRequests} from "./print-requests";
import {patternPrint} from "./pattern-print";
import {patternLints} from "./pattern-lints";
import {attributeStability} from "./attribute-stability";
import {lintPass} from "./lint-pass";
import {helperArguments} from "./payload-attributes";
import {passMacros} from "./macro-passes";
import {callbackMacros} from "./callback-macros";
import {flagSetModule} from "./payload-flag-set";
import {integerTraits} from "./integer-traits";
import {wordCodec} from "./word-codec";
import {byteVectorEncoder} from "./byte-vector-encoder";
import {wordBlocks} from "./word-blocks";
import {limitAttributes} from "./limit-attributes";
import {attributeValues} from "./attribute-integers";
import {wordWrapper} from "./word-wrapper";
import {diagnosticArguments} from "./diagnostic-arguments";
import {wordRecords} from "./word-records";
import {hexRecords} from "./hex-records";
import {tableCodec} from "./table-codec";
import {regionReports} from "./region-reports";
import {regionParameters} from "./region-params";
import {typeSearch} from "./type-search";
import {aggregateLayout} from "./aggregate-layout";
import {layoutConstructors} from "./layout-constructors";
import {eightbyteMachine} from "./eightbyte-machine";
import {stackConvention} from "./stack-convention";
import {registerMachine} from "./register-machine";
import {offsetMachine} from "./offset-machine";
import {wordMachine} from "./word-machine";
import {wrappingIntervals} from "./wrapping-intervals";
import {abiMapping} from "./abi-map";
import {jsonTraits} from "./json-traits";
import {tableMetadata} from "./table-metadata";
import {wordPairs} from "./word-pairs";
import {packedWords} from "./packed-words";
import {indexedVariants} from "./indexed-variants";
import {pairTests} from "./word-pair-tests";
import {blockTests} from "./word-block-tests";
import {codecTests} from "./word-codec-tests";
import {flagRecords} from "./payload-flag-record";
import {localInputModule} from "./input-data";
import {inputModule} from "./input-module";
import {payloadMatches} from "./payload-matches";
import {hostModule} from "./host-module";
import {formattedEnum} from "./host-format";
import {staticRecords} from "./host-statics";
import {sliceIterator} from "./slice-iterator";
import {recordSequences} from "./record-sequences";
import {localEffects} from "./local-effects";
import {analysisDirection} from "./analysis-direction";
import {analysisRecord} from "./analysis-record";
import {analysisCursor} from "./analysis-cursor";
import {analysisVisitor} from "./analysis-visitor";
import {filterVisitor} from "./filter-visitors";
import {deferredDiagnostics} from "./deferred-diagnostics";
import {diagnosticMethods} from "./diagnostic-methods";
import {linkedVisitor} from "./walk-lists";
import {walkingCollector} from "./walk-collect";
import {collectingVisitor} from "./visitor-collect";
import {enumCollector} from "./enum-collector";
import {blockCache} from "./block-cache";
import {graphForwarding} from "./graph-forwarding";
import {graphReferences} from "./graph-references";
import {protocolModule} from "./protocol-module";
import {familyModule} from "./family-module";
import {graphExtension} from "./graph-extension";
import {labelledGraphs} from "./labelled-graphs";
import {graphTests} from "./labelled-graph-tests";
import {rangeTables} from "./range-set";
import {edgeTables} from "./edge-tables";
import {boundEnvironment} from "./bound-environment";
import {edgeCases} from "./edge-cases";
import {rangeCases} from "./range-cases";
import {orderedIndexRecords} from "./ordered-index-records";
import {dequeRecords} from "./deque-records";
import {orderedPairs} from "./ordered-pairs";
import {filteredRecords} from "./filtered-records";
import {callFold} from "./call-fold";
import {indexFold} from "./index-fold";
import {indexedVisitor} from "./visitor-indexed";
import {selectingVisitor} from "./visitor-select";
import {choicePairs} from "./choice-pairs";
import {drawingFunctions} from "./drawing-functions";
import {drawingWriters} from "./drawing-writers";
import {lateFunctions} from "./lint-queries";
import {scalarProduct} from "./receiver-product";
import {receiverModule} from "./receiver-module";
import {directiveModule} from "./directive-module";
import {docTarget} from "./doc-target";
import {attributeSafety} from "./attribute-safety";
import {enumPredicateModule} from "./enum-predicate-module";
import {mappingModule} from "./trait-mapping";
import {queryOperation} from "./query-type-op";
import {assignmentVisitor} from "./assignment-visitor";
import {indexStore} from "./index-store";
import {sortedReport} from "./sorted-report";
import {useSearch} from "./use-search";
import {accessFacts} from "./access-facts";
import {deferredIndex} from "./deferred-index";
import {adjacencyMap} from "./adjacency-map";
import {adjacencyIterators} from "./adjacency-iterators";
import {iteratorState} from "./iterator-state";
import {placeExtension} from "./place-extension";
import {traitValuesModule} from "./trait-values";
import {fluentFormat} from "./fluent-format";
import {solverFast} from "./solver-fast";
import {projectionCache} from "./projection-cache";
import {opaqueTable} from "./opaque-table";
import {fudge} from "./fudge";
import {inferenceSnapshot} from "./inference-snapshot";
import {inferenceLog} from "./inference-log";
import {projectionDispatch} from "./projection-dispatch";
import {higherRanked} from "./higher-ranked";
import {outlivesBounds} from "./outlives-bounds";
import {aliasGoals} from "./alias-goals";
import {internerDelegation} from "./interner-delegation";
import {delegateTrait} from "./trait-delegation";
import {traitConstants} from "./trait-items";
import {constructorTraits} from "./trait-constructors";
import {associatedImpl} from "./associated-impl";
import {inlineForward} from "./inline-forward";
import {characterFactory} from "./character-factory";
import {tupleTraitForward} from "./tuple-trait-forward";
import {enumTraitConversion} from "./enum-trait-conversion";
import {derivedData} from "./derived-data";
import {indexedRecords} from "./indexed-records";
import {collectionRecord} from "./collection-record";
import {indexedConst} from "./indexed-const";
import {verifyCallbacks} from "./verify-callbacks";
import {sessionTools} from "./session-tools";
import {registeredLocals} from "./registered-locals";
import {regionWalk} from "./region-walk";
import {parameterWalk} from "./parameter-walk";
import {spannedWalk} from "./spanned-walk";
import {referenceLists} from "./reference-lists";
import {attributeIndex} from "./attribute-index";
import {indexJoin} from "./index-join";
import {entryQuery} from "./entry-query";
import {recordSpan} from "./record-span";
import {spanCache} from "./span-cache";
import {blockOrder} from "./block-order";
import {pointEmitter} from "./point-emitter";
import {linkedOperations} from "./linked-ops";
import {blockExpr} from "./block-expr";
import {stmtExpr} from "./statement-expr";
import {mirrorBlock} from "./mirror-block";
import {controlBlocks} from "./control-blocks";
import {temporaryLowering} from "./temporary-lowering";
import {operandLowering} from "./operand-lowering";
import {functionPolicy} from "./function-policy";
import {borrowedSlots} from "./borrowed-slots";
import {latchRecords} from "./latch-records";
import {callbackRecords} from "./callback-records";
import {textFilters} from "./text-filters";
import {epochStorage} from "./epoch-storage";
import {fingerprintStore} from "./fingerprint-store";
import {linkedModule} from "./linked-module";
import {orderedModule} from "./ordered-module";
import {reductions} from "./reduction-module";
import {traversal} from "./traversal";
import {boundImpl} from "./associated-impl-bound";
import {scalarTrait} from "./associated-impl-scalar";
import {sliceIndices} from "./slice-indices";
import {vectorRecord} from "./vector-records";
import {recordArray} from "./record-arrays";
import {symbolTable} from "./symbol-tables";
import {numericRecords} from "./numeric-records";
import {recordModule} from "./record-modules";
import {catalogModule} from "./record-catalog-module";
import {textFunctions} from "./scalar-text";
import {sequenceFunctions} from "./sequence-functions";
import {lineFunctions} from "./line-module";
import {optionRecords} from "./option-record";
import {numericComponents} from "./component-record";
import {testModule} from "./test-module";
import {forwardTests} from "./test-forward";
import {literalMacro} from "./literal-macro";
import {attributeComment,attributeError,metadataAttribute} from "./item-attributes";
import {recordTable} from "./record-tables";
import {instantiateFields,parameterBlock,type RecordInstance} from "./generic-functions";
import {functionHeader,genericBindings,parametersAt,unsupportedItem} from "./item-syntax";
import {argumentCall,argumentPrelude} from "./argument-prelude";
import { turbofish } from "./associated-functions";
import { markerPlan } from "./marker-trait";
import {expandUseMacros} from "./macro-imports";
import { cRecords } from "./c-records";
import {constantTable,checkedConstants} from "./constant-table";
import {providerModule} from "./query-provider";
import {displayRecord} from "./record-display";
import { vectorCopy, vectorMethods } from "./vector-wrapper";
import { enumDispatch, renderDispatch } from "./enum-dispatch";
import {enumImplStart,enumPredicates,type EnumFields} from "./enum-methods";
import { associatedTypes, traitIntersection } from "./associated-types";
import {payloadType,tupleArity,type Payload,type PayloadInstance} from "./payload-enum";
import { genericChoice, type TuplePattern } from "./tuple-enum";
import { similarity } from "./similarity";
import {enumSymbols} from "./enum-symbols";
import { derivedImports } from "./derive-imports";
import { constructorObject, type CheckedConstructor } from "./record-constants";
import { integerText, typedIntegerText } from "./package-constants";
import {decodeRustString} from "./unescape";
import { literalArms, unitEnum } from "./unit-enum";
import { scalarBlock, scalarName, scalarSignature, type ScalarSignature } from "./scalar-block";
import { itemEnd, stringItemEnd, constSliceElement, configuredItems, groupEnd, hostCfg, identifierName, identifierToken, rustTokens, tsName } from "./rust";
import { BindingConflict, bootstrapUse, readDirective, publicTupleField, visibility as readVisibility, type EnumLayout, type Directives, type ResolveUse, type Use } from "./use";

// Resolve forward references such as TokenKind::Literal.kind before rendering.
function enumLayouts(tokens: string[]) {
  const layouts = new Map<string, EnumLayout>();
  const variants=new Map<string,string[]>();
  const arities=new Map<string,number>(),multi=new Set<string>();
  const recordVariants=new Set<string>();
  const bindings=new Set<string>();
  const traitNames=new Set<string>();
  const localTypes=new Set<string>(),unitStructs=new Set<string>(),stringItems=new Set<string>();
  const regionAliases=new Set<string>();
  const recordParameters=new Map<string,{regions:number;types:number}>();
  const signatures=new Map<string,ScalarSignature>();
  const directives:Directives={uses:[],modules:[]};
  const code = tokens.filter(token => !token.startsWith("//"));
  // Unexpanded token trees may contain placeholders such as use $ty::*.
  // They do not contribute a local glob until the invocation is expanded.
  const opaque=(i:number)=>code[i-1]==="!" && /^\w+$/.test(code[i-2]) ||
    code[i-3]==="macro_rules" || code[i-2]==="macro";
  let blockGlob=false;
  for (let i = 0; i < code.length; i++) {
    const word=code[i];
    if (["(","[","{"].includes(word)) {
      const end=groupEnd(code,i);
      // A block-local glob may shadow any variant. Leave its resolution
      // to the normal import pass, which sees each lexical scope.
      if (word==="{" && !opaque(i)) {
        for (let j=i+1;j<end;j++) {
          if (["(","[","{"].includes(code[j]) && opaque(j)) { j=groupEnd(code,j)-1; continue; }
          if (code[j]==="use" && code[j+1]!=="<" && [";","{","}"].includes(code[j-1])) {
            const local:Directives={uses:[],modules:[]};
            j=readDirective(code,j,local)-1;
            if (local.uses.some(u=>u.glob)) blockGlob=true;
          }
        }
      }
      i=end-1;
      continue;
    }
    if (word==="use" || (word==="pub" && code[readVisibility(code,i).end]==="use")) {
      i=readDirective(code,i,directives)-1;
      continue;
    }
    if (["enum","fn","struct","type","mod","const"].includes(word) || (word==="static" && code[i-1]!=="'")) bindings.add(code[i+1]);
    if(word==="fn"){
      const signature=scalarSignature(code,i);
      if(signature){
        const name=identifierName(code[i+1]).normalize("NFC");
        if(signatures.has(name))throw new SyntaxError("重複的函式 "+name);
        signatures.set(name,signature);
      }
    }
    if (word==="trait") traitNames.add(code[i+1]);
    if (["enum","struct","type"].includes(word)) localTypes.add(code[i+1]);
    if (word==="type" && code[i+2]==="<" && code[i+3]==="'") regionAliases.add(code[i+1]);
    if (word==="struct" && code[i+2]===";") unitStructs.add(code[i+1]);
    if (word==="struct" && code[i+2]==="<") {
      const {params,end}=parametersAt(code,i+2);
      if (["{","(","where"].includes(code[end])) {
        const regions=params.filter(row=>row[0]==="'").length;
        recordParameters.set(code[i+1],{regions,types:params.length-regions});
      }
    }
    if ((word==="const" || word==="static") && stringItemEnd(code,i)) stringItems.add(code[i+1]);
    if (word !== "enum") continue;
    const {params,end}=parametersAt(code,i+2);
    if (code[end]!=="{" || (params.length && genericChoice(code,i+1))) continue;
    const name = code[i+1], members:string[]=[];
    let units = false, fields = false, tuples=false;
    i = end+1;
    while (i < code.length && code[i] !== "}") {
      if (code[i]==="#" && code[i+1]==="[") { i=groupEnd(code,i+1); continue; }
      members.push(code[i++]);
      if (code[i] === "(" || code[i] === "{") {
        if (code[i]==="(") {
          tuples=true;
          const count=tupleArity(code,i);
          arities.set(name+"."+code[i-1],count);
          if (count!==1) multi.add(name);
        } else recordVariants.add(name+"."+code[i-1]);
        fields = true;
        i=groupEnd(code,i);
      } else {
        units = true;
        if (code[i] === "=") i += code[i+1]==="-" ? 3 : 2;
      }
      if (code[i] === ",") i++;
    }
    if (params.length) {
      if (!tuples) continue;
      const regions=params.filter(row=>row[0]==="'").length;
      recordParameters.set(name,{regions,types:params.length-regions});
    }
    variants.set(name,members);
    if (tuples) layouts.set(name,"tuple");
    else if (fields) layouts.set(name,units&&enumImplStart(code,i+1,name)<0?"mixed":"payload");
  }
  // Private globs from local enums can be resolved directly at use sites.
  // Do not hide public reexports, or compete with a nonlocal wildcard.
  const owner=(u:Use)=>u.path.length===1 || (u.path.length===2 && u.path[0]==="self")
    ? u.path.at(-1) : undefined;
  const globs=directives.uses.filter(u=>u.glob);
  const direct=!blockGlob && globs.length>0 && globs.every(u=>!u.vis && variants.has(owner(u) ?? ""));
  const imported=new Map<string,string|null>();
  for (const u of directives.uses) if (!u.glob) bindings.add(u.local);
  if (direct) {
    for (const u of globs) {
      const name=owner(u)!;
      for (const v of variants.get(name)!) {
        if (bindings.has(v)) continue;
        imported.set(v,imported.has(v) && imported.get(v)!==name ? null : name);
      }
    }
  }
  return {layouts,variants,arities,multi,recordVariants,direct,imported,bindings,localTypes,traitNames,regionAliases,recordParameters,unitStructs,stringItems,uses:directives.uses,signatures};
}

export class InactiveCfgError extends SyntaxError {
  constructor(readonly score?:number){
    super("cfg 未啟用此檔案的程式內容，未翻譯"+(score===undefined?"":"（原檔相似度 "+(100*score).toFixed(2)+"%）"));
  }
}

// Translate enabled Rust items only. A target with no active implementation
// cannot establish coverage for the source hidden behind cfg.
export function translateItems(source: string, compatPath: string, resolveUse: ResolveUse = bootstrapUse, input=rustTokens(source,true), declarations?: ReadonlySet<string>, concrete?:ReadonlySet<string>,virtuals?:import("./program-args").ProgramRuntime): string {
  const {tokens:configured,inactive}=configuredItems(input,resolveUse.cfg ?? hostCfg());
  if(resolveUse.recordIndex&&input.includes("cfg_select")&&input.includes("as_chunks")&&input.includes("target_feature")){
    const vector=byteDispatch(source,resolveUse.recordIndex,resolveUse.cfg??hostCfg());
    if(vector)return vector;
  }
  if(inactive && configured.every(t=>t.startsWith("//")))throw new InactiveCfgError();
  const tokens = resolveUse.include?.(configured) ?? configured;
  const settings=limitAttributes(tokens,resolveUse.recordIndex);
  if(settings)return settings;
  const parsedValues=attributeValues(tokens,resolveUse.recordIndex);
  if(parsedValues)return parsedValues;
  const wrapper=wordWrapper(tokens,resolveUse);
  if(wrapper)return wrapper;
  const collections=diagnosticCollections(tokens,resolveUse.recordIndex);
  if(collections)return collections;
  const argumentMethods=diagnosticArguments(tokens,resolveUse.recordIndex);
  if(argumentMethods)return argumentMethods;
  if(resolveUse.recordIndex&&resolveUse.cfg?.has("test")&&tokens.includes("and_then")&&tokens.includes("macro_rules")&&
     tokens.includes("as_deref")&&tokens.includes("concat")&&tokens.includes("assert_eq")&&tokens.includes("test")){
    return positionalTests(tokens,resolveUse.recordIndex());
  }
  if(resolveUse.recordIndex&&tokens.includes("as_ptr")&&tokens.includes("len_utf8")&&tokens.includes("chars")&&
     tokens.includes("Copy")&&tokens.includes("Debug")&&tokens.includes("min")&&tokens.includes("max")){
    return scalarNamespace(tokens,resolveUse.recordIndex());
  }
  if(resolveUse.recordIndex&&(tokens.includes("is_ascii_alphabetic")||tokens.includes("is_ascii_digit"))&&tokens.includes("InnerSpan")&&
     tokens.includes("ToString")&&tokens.includes("Iterator")&&tokens.includes("FnMut")&&tokens.includes("size_hint")){
    return positionalModule(tokens,resolveUse.recordIndex());
  }
  if(resolveUse.recordIndex&&tokens.includes("PhantomData")&&tokens.includes("NonNull")&&tokens.includes("to_rust")){
    const brands=opaqueBrands(tokens,resolveUse.recordIndex);
    if(brands)return brands;
  }
  if(resolveUse.recordIndex&&tokens.includes("Debug")&&tokens.includes("expect")&&tokens.includes("write_str")){
    const display=ffiDisplay(tokens,resolveUse.recordIndex);
    if(display)return display;
  }
  if(resolveUse.recordIndex&&tokens.includes("RefCell")&&tokens.includes("as_opaque")&&tokens.includes("FnOnce")){
    const module=ffiBuffers(tokens,resolveUse.recordIndex,resolveUse.cfg??hostCfg());
    if(module)return module;
  }
  if(resolveUse.recordIndex&&resolveUse.cRuntimePath&&tokens.includes("SmallVec")&&tokens.includes("from_bytes_with_nul_unchecked")&&tokens.includes("Deref"))
    return byteWrapper(tokens,resolveUse.recordIndex().scope,resolveUse.cRuntimePath).ts;
  if(!inactive){
    if(resolveUse.recordIndex){
      const gates=featureGates(tokens,source,resolveUse.recordIndex);if(gates)return gates;
      const library=featureLibrary(tokens,resolveUse.recordIndex);if(library)return library;
      const collector=libraryCollector(tokens,resolveUse.recordIndex);if(collector)return collector;
      const blocks=blockLowering(tokens,resolveUse.recordIndex);if(blocks)return blocks;
      const contract=contractLowering(tokens,resolveUse.recordIndex);if(contract)return contract;
      const requests=printRequests(tokens,resolveUse.recordIndex);if(requests)return requests;
      const assembly=operandAssembly(tokens,resolveUse.recordIndex);if(assembly)return assembly;
      const allocators=allocatorWrappers(tokens,resolveUse.recordIndex);if(allocators)return allocators;
      const debugWriter=debugWriters(tokens,resolveUse.recordIndex);if(debugWriter)return debugWriter;
      const debugLine=debugLines(tokens,resolveUse.recordIndex);if(debugLine)return debugLine;
      const frameWriter=resolveUse.cfg&&frameWriters(tokens,resolveUse.recordIndex,resolveUse.cfg);if(frameWriter)return frameWriter;
      const imageWriter=resolveUse.cfg&&imageWriters(tokens,resolveUse.recordIndex,resolveUse.cfg);if(imageWriter)return imageWriter;
      const unwind=unwindTables(tokens,resolveUse.recordIndex);if(unwind)return unwind;
      const sections=relocationWriter(tokens,resolveUse.recordIndex,resolveUse.cfg?.has("debug_assertions")??true);if(sections)return sections;
      const tools=toolchain(tokens,resolveUse.recordIndex,resolveUse.cfg??hostCfg());if(tools)return tools;
      const digest=stableMangle(tokens,resolveUse.recordIndex);if(digest)return digest;
      const shims=allocatorBlocks(tokens,resolveUse.recordIndex);if(shims)return shims;
      const trees=treeRecovery(tokens,resolveUse.recordIndex);if(trees)return trees;
      const delimiter=delimiterDiagnostic(tokens,resolveUse.recordIndex);if(delimiter)return delimiter;
      const edges=classifyEdges(tokens,resolveUse.recordIndex);if(edges)return edges;
      const closures=closureLowering(tokens,resolveUse.recordIndex);if(closures)return closures;
      const print=patternPrint(tokens,resolveUse.recordIndex);if(print)return print;
      const missing=patternLints(tokens,resolveUse.recordIndex);if(missing)return missing;
      const features=featureState(tokens,resolveUse.recordIndex);if(features)return features;
      const stability=attributeStability(tokens,source,resolveUse.recordIndex);if(stability)return stability;
      const table=attributeTable(tokens,resolveUse.recordIndex);if(table)return table;
      const context=expressionContext(tokens,resolveUse.recordIndex);if(context)return context;
      const family=enumFamilies(tokens,resolveUse.recordIndex);if(family)return family;
      const level=levelRecords(tokens,resolveUse);if(level)return level;
      const templates=templateModule(tokens,resolveUse.recordIndex,!!resolveUse.cfg?.has("debug_assertions"));
      if(templates)return templates;
      const proc=literalMacro(tokens,resolveUse.recordIndex);
      if(proc)return proc;
    }
    const callbacks=callbackMacros(tokens);
    if(callbacks)return callbacks;
    const passes=passMacros(source,tokens,resolveUse.recordIndex);
    if(passes)return passes;
    const members=memberMacros(source,tokens,resolveUse.recordIndex);
    if(members)return members;
    const transcribers=macroTranscribers(source,tokens,resolveUse.recordIndex?()=>resolveUse.recordIndex!().scope:undefined);
    if(transcribers)return transcribers;
    const mixedMacros=macroFunctions(source,tokens,resolveUse.recordIndex,text=>
      translateItems(text,compatPath,resolveUse,rustTokens(text,"docs"),declarations,concrete,virtuals),resolveUse);
    if(mixedMacros)return mixedMacros;
    const aliases=collectionAliases(source,tokens,resolveUse.recordIndex,resolveUse.cfg??hostCfg());
    if(aliases)return aliases;
    const expectations=expectationTable(tokens,resolveUse,resolveUse.compatPath??compatPath);
    if(expectations)return expectations;
    const pairs=pairModule(tokens,resolveUse.recordIndex);
    if(pairs)return pairs;
    const table=tableLookup(tokens,resolveUse,resolveUse.compatPath??compatPath);
    if(table)return table;
    const strings=stringMatches(tokens,resolveUse.compatPath??compatPath);
    if(strings)return strings;
    if(tokens.includes("strip_prefix")&&tokens.includes("split_once")&&tokens.includes("unimplemented")&&tokens.includes("match")){
      const nested=includedMatch(source,resolveUse);
      if(nested)return nested;
    }
    const operations=integerTraits(tokens,resolveUse);
    if(operations)return operations;
    const blockSuite=blockTests(tokens,resolveUse);
    if(blockSuite)return blockSuite;
    const regionReport=regionReports(tokens,resolveUse.recordIndex);
    if(regionReport)return regionReport;
    if(resolveUse.recordIndex&&tokens.includes("try_demangle")&&tokens.includes("find_attr")&&tokens.includes("with_no_trimmed_paths")&&tokens.includes("identity_for_item"))
      return symbolDumps(tokens,resolveUse.recordIndex());
    const qualifiedNames=symbolNames(tokens,resolveUse.recordIndex,!!resolveUse.cfg?.has("debug_assertions"),resolveUse.compatPath??compatPath);
    if(qualifiedNames)return qualifiedNames;
    const patterns=patternIterators(tokens,resolveUse.recordIndex);
    if(patterns)return patterns;
    const captures=captureCollector(tokens,resolveUse.recordIndex);
    if(captures)return captures;
    const bodies=bodyCollector(tokens,resolveUse.recordIndex);
    if(bodies)return bodies;
    const mismatch=staticMismatch(tokens,resolveUse.recordIndex);
    if(mismatch)return mismatch;
    const explain=regionExplanation(tokens,resolveUse.recordIndex);
    if(explain)return explain;
    const reportLifetimes=lifetimeReporter(tokens,source,resolveUse.recordIndex);
    if(reportLifetimes)return reportLifetimes;
    const search=typeSearch(tokens,resolveUse.recordIndex,resolveUse.cfg?.has("debug_assertions")??true);
    if(search)return search;
    const paramsReport=regionParameters(tokens,resolveUse.recordIndex,resolveUse.cfg?.has("debug_assertions")??true);
    if(paramsReport)return paramsReport;
    const intervals=wrappingIntervals(tokens,resolveUse.recordIndex,resolveUse.cfg?.has("debug_assertions")??true);if(intervals)return intervals;
    const words=wordMachine(tokens,resolveUse.recordIndex,resolveUse.cfg);if(words)return words;
    const offsets=offsetMachine(tokens,resolveUse.recordIndex);if(offsets)return offsets;
    const initialLayouts=layoutConstructors(tokens,resolveUse.recordIndex);if(initialLayouts)return initialLayouts;
    const eightbytes=eightbyteMachine(tokens,resolveUse.recordIndex);if(eightbytes)return eightbytes;
    const stackABI=stackConvention(tokens,resolveUse.recordIndex);if(stackABI)return stackABI;
    const registers=registerMachine(tokens,resolveUse.recordIndex,resolveUse.cfg?.has("debug_assertions")??true);if(registers)return registers;
    const layoutReport=aggregateLayout(tokens,resolveUse.recordIndex);if(layoutReport)return layoutReport;
    const abiReport=abiMapping(tokens,resolveUse.recordIndex);if(abiReport)return abiReport;
    const jsonReport=jsonTraits(tokens,resolveUse);if(jsonReport)return jsonReport;
    const metadataReport=tableMetadata(tokens,resolveUse.recordIndex);
    if(metadataReport)return metadataReport;
    const codecTable=tableCodec(tokens,resolveUse.recordIndex);
    if(codecTable)return codecTable;
    const hexRecord=hexRecords(tokens,resolveUse);if(hexRecord)return hexRecord;
    const wordRecord=wordRecords(tokens,resolveUse);
    if(wordRecord)return wordRecord;
    const wordPair=wordPairs(tokens,resolveUse);
    if(wordPair)return wordPair;
    const packedWord=resolveUse.recordIndex&&packedWords(tokens,resolveUse.recordIndex);
    if(packedWord)return packedWord;
    const pairSuite=pairTests(tokens,resolveUse);
    if(pairSuite)return pairSuite;
    const indexedFamily=indexedVariants(tokens,resolveUse);
    if(indexedFamily)return indexedFamily;
    const wordBlock=wordBlocks(tokens,resolveUse);
    if(wordBlock)return wordBlock;
    const codec=wordCodec(tokens,resolveUse);
    if(codec)return codec;
    const encoder=byteVectorEncoder(tokens,resolveUse);
    if(encoder)return encoder;
    const codecSuite=codecTests(tokens,resolveUse);
    if(codecSuite)return codecSuite;
    const vectors=pathVectors(tokens,resolveUse);
    if(vectors)return vectors;
    if(resolveUse.recordIndex&&resolveUse.cfg?.has("test")&&tokens.includes("test")&&!tokens.includes("use")&&tokens.includes("::")){
      const delegate=forwardTests(tokens,resolveUse.recordIndex(),(s,row)=>translateItems(s,compatPath,undefined,row));
      if(delegate)return delegate;
    }
    const terminal=terminalWriter(tokens,resolveUse);
    if(terminal)return terminal;
    const deriveSyntax=syntaxDerives(tokens,resolveUse);if(deriveSyntax)return deriveSyntax;
    const modelSyntax=syntaxModel(source,tokens,resolveUse);if(modelSyntax)return modelSyntax;
    const itemSyntax=syntaxItems(source,tokens,resolveUse);if(itemSyntax)return itemSyntax;
    const syntaxTests=syntaxModelTests(source,tokens,resolveUse);if(syntaxTests)return syntaxTests;
    const parserSyntax=syntaxParsers(source,tokens,resolveUse);if(parserSyntax)return parserSyntax;
    const args=argumentFiles(tokens,resolveUse);if(args)return args;
    const writer=styleWriter(tokens,resolveUse,resolveUse.compatPath??compatPath);
    if(writer)return writer;
    const undoTests=snapshotTests(tokens,resolveUse);
    if(undoTests)return undoTests;
    const tests=testModule(tokens,resolveUse,resolveUse.compatPath??compatPath);
    if(tests)return tests;
    const sequences=sequenceFunctions(tokens,resolveUse);
    if(sequences)return sequences;
    const lines=lineFunctions(tokens,resolveUse);
    if(lines)return lines;
    const options=optionRecords(tokens,resolveUse);
    if(options)return options;
    const components=numericComponents(tokens,resolveUse);
    if(components)return components;
    const text=textFunctions(tokens,resolveUse,resolveUse.compatPath??compatPath);
    if(text)return text;
  }
  if (tokens.includes("impl")) {
    const markers=resolveUse.markerTrait && markerPlan(tokens);
    if (markers) return resolveUse.markerTrait!(markers);
    const factories=resolveUse.recordImpl?.(tokens);
    if (factories) return factories;
  }
  if(!inactive&&resolveUse.recordIndex){
    const catalog=catalogModule(tokens,resolveUse.recordIndex);
    if(catalog)return catalog;
    const constructors=constructorTraits(tokens,resolveUse.recordIndex);
    if(constructors)return constructors;
    const fluent=fluentFormat(tokens,resolveUse.recordIndex);
    if(fluent)return fluent;
    const fast=solverFast(tokens,resolveUse.recordIndex);
    if(fast)return fast;
    const project=projectionCache(tokens,resolveUse.recordIndex);
    if(project)return project;
    const opaque=opaqueTable(tokens,resolveUse.recordIndex);
    if(opaque)return opaque;
    const fudged=fudge(tokens,resolveUse.recordIndex,resolveUse.cfg?.has("debug_assertions")??true);
    if(fudged)return fudged;
    const snapshot=inferenceSnapshot(tokens,resolveUse.recordIndex);
    if(snapshot)return snapshot;
    const undo=inferenceLog(tokens,resolveUse.recordIndex);
    if(undo)return undo;
    const dispatch=projectionDispatch(tokens,resolveUse.recordIndex);
    if(dispatch)return dispatch;
    const ranked=higherRanked(tokens,resolveUse.recordIndex);
    if(ranked)return ranked;
    const bounds=outlivesBounds(tokens,resolveUse.recordIndex,resolveUse.cfg?.has("debug_assertions")??true);
    if(bounds)return bounds;
    const aliases=aliasGoals(tokens,resolveUse.recordIndex,resolveUse.cfg?.has("debug_assertions")??true);
    if(aliases)return aliases;
    const wrappers=internerDelegation(tokens,resolveUse.recordIndex);
    if(wrappers)return wrappers;
    const delegate=delegateTrait(tokens,resolveUse.recordIndex);
    if(delegate)return delegate;
    const constants=traitConstants(tokens,resolveUse.recordIndex);
    if(constants)return constants;
    if(tokens.includes("macro")&&tokens.includes("gate_diagnostic_attr")&&tokens.includes("parse_directive_items"))
      return directiveModule(tokens,resolveUse.recordIndex(),source);
    const predicate=enumPredicateModule(tokens,resolveUse.recordIndex);
    if(predicate)return predicate;
    const safetyCheck=attributeSafety(tokens,resolveUse.recordIndex,source);
    if(safetyCheck)return safetyCheck;
    const check=docTarget(tokens,resolveUse.recordIndex,source);
    if(check)return check;
    const queryOp=queryOperation(tokens,resolveUse.recordIndex);
    if(queryOp)return queryOp;
    const assignments=assignmentVisitor(tokens,resolveUse.recordIndex);
    if(assignments)return assignments;
    const store=indexStore(tokens,resolveUse.recordIndex);
    if(store)return store;
    const indexAttrs=attributeIndex(tokens,resolveUse.recordIndex);
    if(indexAttrs)return indexAttrs;
    const joined=indexJoin(tokens,resolveUse.recordIndex);
    if(joined)return joined;
    const entryProvider=entryQuery(tokens,resolveUse.recordIndex);
    if(entryProvider)return entryProvider;
    const recorder=recordSpan(tokens,resolveUse.recordIndex);
    if(recorder)return recorder;
    const ast=blockExpr(tokens,resolveUse.recordIndex);
    if(ast)return ast;
    const asStatement=stmtExpr(tokens,resolveUse.recordIndex);
    if(asStatement)return asStatement;
    const mirror=mirrorBlock(tokens,resolveUse.recordIndex);
    if(mirror)return mirror;
    const blocks=controlBlocks(tokens,resolveUse.recordIndex,resolveUse.cfg?.has("debug_assertions")??true);
    if(blocks)return blocks;
    const temporary=temporaryLowering(tokens,resolveUse.recordIndex);
    if(temporary)return temporary;
    const loweredOperand=operandLowering(tokens,resolveUse.recordIndex);
    if(loweredOperand)return loweredOperand;
    const linkedChain=linkedOperations(tokens,resolveUse.recordIndex);
    if(linkedChain)return linkedChain;
    const points=pointEmitter(tokens,resolveUse.recordIndex);
    if(points)return points;
    const walkOrder=blockOrder(tokens,resolveUse.recordIndex);
    if(walkOrder)return walkOrder;
    const cacheView=spanCache(tokens,resolveUse.recordIndex);
    if(cacheView)return cacheView;
    const policyFn=functionPolicy(tokens,resolveUse.recordIndex,resolveUse.cfg?.has("debug_assertions")??true);
    if(policyFn)return policyFn;
    const references=referenceLists(tokens,resolveUse.recordIndex);
    if(references)return references;
    const spans=spannedWalk(tokens,resolveUse.recordIndex);
    if(spans)return spans;
    const paramWalk=parameterWalk(tokens,resolveUse.recordIndex);
    if(paramWalk)return paramWalk;
    const regionWalks=regionWalk(tokens,resolveUse.recordIndex);
    if(regionWalks)return regionWalks;
    const locals=registeredLocals(tokens,resolveUse.recordIndex);
    if(locals)return locals;
    const tools=sessionTools(tokens,resolveUse.recordIndex);
    if(tools)return tools;
    const verifyHash=verifyCallbacks(tokens,resolveUse.recordIndex);
    if(verifyHash)return verifyHash;
    const slotsByGuard=borrowedSlots(tokens,resolveUse.recordIndex);
    if(slotsByGuard)return slotsByGuard;
    const latches=latchRecords(tokens,resolveUse.recordIndex);
    if(latches)return latches;
    const callbacks=callbackRecords(tokens,resolveUse.recordIndex);
    if(callbacks)return callbacks;
    const filter=textFilters(tokens,resolveUse.recordIndex);
    if(filter)return filter;
    const epoch=epochStorage(tokens,resolveUse.recordIndex,resolveUse.cfg?.has("debug_assertions")??true);
    if(epoch)return epoch;
    const fingerprint=fingerprintStore(tokens,resolveUse.recordIndex);
    if(fingerprint)return fingerprint;
    const report=sortedReport(tokens,resolveUse.recordIndex);
    if(report)return report;
    const search=useSearch(tokens,resolveUse.recordIndex);
    if(search)return search;
    const facts=accessFacts(tokens,resolveUse.recordIndex);
    if(facts)return facts;
    const delayed=deferredIndex(tokens,resolveUse.recordIndex);
    if(delayed)return delayed;
    const chunks=adjacencyMap(tokens,resolveUse.recordIndex);
    if(chunks)return chunks;
    const adjacency=adjacencyIterators(tokens,resolveUse.recordIndex);
    if(adjacency)return adjacency;
    const iteratorResult=iteratorState(tokens,resolveUse.recordIndex);
    if(iteratorResult)return iteratorResult;
    const extension=placeExtension(tokens,resolveUse.recordIndex);
    if(extension)return extension;
    const mapping=mappingModule(tokens,resolveUse.recordIndex);
    if(mapping)return mapping;
    const values=traitValuesModule(tokens,resolveUse.recordIndex,source);
    if(values)return values;
    const deferred=deferredDiagnostics(tokens,resolveUse.recordIndex);
    if(deferred)return deferred;
    const diagnostic=diagnosticMethods(tokens,resolveUse.recordIndex,resolveUse.isDerive,(rows,classes)=>
      renderItems(inlineForward(rows,resolveUse),resolveUse.compatPath??compatPath,resolveUse,[],[],new Set(),source,undefined,undefined,undefined,undefined,classes));
    if(diagnostic)return diagnostic;
    const lists=linkedVisitor(tokens,resolveUse);
    if(lists)return lists;
    const walker=walkingCollector(tokens,resolveUse.recordIndex);
    if(walker)return walker;
    if(tokens.includes("AssertUnwindSafe")&&tokens.includes("catch_unwind")){
      if(tokens.includes("map_err")&&tokens.includes("resume_unwind")&&
          tokens.some((t,i)=>t==="impl"&&tokens[i+1]==="!"&&tokens[i+2]==="Send"))
        return markerBoundary(tokens,resolveUse.recordIndex());
      const boundary=unwindModule(tokens,resolveUse.recordIndex().scope);
      if(boundary)return boundary;
    }
    const collecting=collectingVisitor(tokens,resolveUse.recordIndex);
    if(collecting)return collecting;
    const collector=enumCollector(tokens,resolveUse.recordIndex);
    if(collector)return collector;
    const cachedBlocks=blockCache(tokens,resolveUse.recordIndex);if(cachedBlocks)return cachedBlocks;
    const protocol=protocolModule(tokens,resolveUse.recordIndex);
    if(protocol)return protocol;
    const family=familyModule(tokens,resolveUse.recordIndex);
    if(family)return family;
    const graphDelegate=graphForwarding(tokens,resolveUse.recordIndex);
    if(graphDelegate)return graphDelegate;
    const referenceGraph=graphReferences(tokens,resolveUse.recordIndex);
    if(referenceGraph)return referenceGraph;
    const extendedGraph=graphExtension(tokens,resolveUse.recordIndex);
    if(extendedGraph)return extendedGraph;
    const labelled=labelledGraphs(tokens,resolveUse.recordIndex);
    if(labelled)return labelled;
    const graphs=graphTests(tokens,resolveUse);
    if(graphs)return graphs;
    const edgeSuite=edgeCases(tokens,resolveUse);
    if(edgeSuite)return edgeSuite;
    const snapshots=edgeTables(tokens,resolveUse.recordIndex);
    if(snapshots)return snapshots;
    const environment=boundEnvironment(tokens,resolveUse.recordIndex);
    if(environment)return environment;
    const intervals=rangeTables(tokens,resolveUse.recordIndex);
    if(intervals)return intervals;
    const rangeSuite=rangeCases(tokens,resolveUse);
    if(rangeSuite)return rangeSuite;
    const orderedIndex=orderedIndexRecords(tokens,resolveUse.recordIndex);
    if(orderedIndex)return orderedIndex;
    const deque=dequeRecords(tokens,resolveUse.recordIndex);
    if(deque)return deque;
    const orderedPair=orderedPairs(tokens,resolveUse.recordIndex);
    if(orderedPair)return orderedPair;
    const filtered=filteredRecords(tokens,resolveUse.recordIndex);
    if(filtered)return filtered;
    const loweredCall=callFold(tokens,resolveUse.recordIndex);
    if(loweredCall)return loweredCall;
    const owned=ownedForeign(tokens,resolveUse.recordIndex);
    if(owned)return owned;
    const ffiOwner=foreignBuilder(tokens,resolveUse.recordIndex);
    if(ffiOwner)return ffiOwner;
    const derives=deriveBuilders(tokens,resolveUse.recordIndex);
    if(derives)return derives;
    const typeTree=typeTrees(tokens,resolveUse);if(typeTree)return typeTree;
    const encoding=signatureEncoding(tokens,resolveUse);if(encoding)return encoding;
    const stackGraph=graphStack(tokens,resolveUse);if(stackGraph)return stackGraph;
    const componentCheck=graphCycles(tokens,resolveUse);if(componentCheck)return componentCheck;
    const componentTests=graphStackTests(source,tokens,resolveUse);if(componentTests)return componentTests;
    const termRelations=aliasRelations(tokens,resolveUse);if(termRelations)return termRelations;
    const representation=representationQuery(tokens,resolveUse);if(representation)return representation;
    const limits=layoutLimits(tokens,resolveUse);if(limits)return limits;
    const invariants=layoutInvariants(tokens,resolveUse);if(invariants)return invariants;
    const dumps=layoutDump(tokens,resolveUse);if(dumps)return dumps;
    const abis=abiReports(tokens,resolveUse);if(abis)return abis;
    const callee=calleeFunctions(tokens,resolveUse);if(callee)return callee;
    const global=globalSection(tokens,resolveUse);if(global)return global;
    const regions=regionOperations(tokens,resolveUse);if(regions)return regions;
    const diagnosticError=diagnosticErrors(tokens,resolveUse,source);if(diagnosticError)return diagnosticError;
    const messages=messageFields(tokens,resolveUse);if(messages)return messages;
    const encoder=hashEncoder(tokens,resolveUse);if(encoder)return encoder;
    const hashedList=listHash(tokens,resolveUse);if(hashedList)return hashedList;
    const hashedExamples=hashTests(tokens,resolveUse);if(hashedExamples)return hashedExamples;
    const resolvedOwners=resolverOwners(tokens,resolveUse);if(resolvedOwners)return resolvedOwners;
    const codegenAttrs=codegenAttributes(tokens,resolveUse);if(codegenAttrs)return codegenAttrs;
    const scopes=scopeTrees(tokens,resolveUse);if(scopes)return scopes;
    const pattern=typePatternPrint(tokens,resolveUse);if(pattern)return pattern;
    const abiMap=abiMappings(tokens,resolveUse);if(abiMap)return abiMap;
    const vRegions=regionVisitors(tokens,resolveUse);if(vRegions)return vRegions;
    const fresh=freshFolders(tokens,resolveUse);if(fresh)return fresh;
    const remap=remapFolders(tokens,resolveUse);if(remap)return remap;
    const implQueries=inherentQueries(tokens,resolveUse);
    if(implQueries)return implQueries;
    const reexport=rejectionAliases(tokens,resolveUse);
    if(reexport)return reexport;
    const rejection=rejectionQueries(tokens,resolveUse);
    if(rejection)return rejection;
    const exportGroup=symbolExports(tokens,resolveUse);
    if(exportGroup)return exportGroup;
    const componentGroup=componentQueries(tokens,resolveUse.recordIndex);
    if(componentGroup)return componentGroup;
    const profileGroup=profileQueries(tokens,resolveUse.recordIndex);
    if(profileGroup)return profileGroup;
    const parentGroup=parentTrees(tokens,resolveUse);
    if(parentGroup)return parentGroup;
    const guardGroup=guardBorrows(tokens,resolveUse.recordIndex);
    if(guardGroup)return guardGroup;
    const tempGroup=tempBuilder(tokens,resolveUse.recordIndex);
    if(tempGroup)return tempGroup;
    const predicates=predicateEvaluation(tokens,resolveUse.recordIndex,resolveUse.cfg?.has("debug_assertions")??true);
    if(predicates)return predicates;
    const canonicalQuery=canonicalProviders(tokens,resolveUse.recordIndex,resolveUse.cfg?.has("debug_assertions")??true);
    if(canonicalQuery)return canonicalQuery;
    const boundChecks=boundQueries(tokens,resolveUse.recordIndex);
    if(boundChecks)return boundChecks;
    const patterns=patternColumns(tokens,resolveUse.recordIndex);
    if(patterns)return patterns;
    const metadata=debugScope(tokens,resolveUse.recordIndex);
    if(metadata)return metadata;
    const inline=inlineLint(tokens,resolveUse.recordIndex);
    if(inline)return inline;
    const packed=borrowLint(tokens,resolveUse.recordIndex);
    if(packed)return packed;
    const forwardedLint=delegateLint(tokens,resolveUse.recordIndex);
    if(forwardedLint)return forwardedLint;
    const counterQueries=counterQuery(tokens,resolveUse.recordIndex);
    if(counterQueries)return counterQueries;
    const savedArtifacts=saveArtifacts(tokens,resolveUse.recordIndex);
    if(savedArtifacts)return savedArtifacts;
    const rootContext=typeckRoot(tokens,resolveUse.recordIndex);if(rootContext)return rootContext;
    const converted=clifConversions(tokens,resolveUse.recordIndex);
    if(converted)return converted;
    const tableDispatch=clifDispatch(tokens,resolveUse.recordIndex);
    if(tableDispatch)return tableDispatch;
    const addressOps=clifAddress(tokens,resolveUse.recordIndex);
    if(addressOps)return addressOps;
    const reports=bufferedDiagnostics(tokens,resolveUse.recordIndex);
    if(reports)return reports;
    const objectReader=foreignReader(tokens,resolveUse.recordIndex);
    if(objectReader)return objectReader;
    const profiling=profileCallbacks(tokens,resolveUse.recordIndex);
    if(profiling)return profiling;
    const sliceAPI=sliceWrappers(tokens,resolveUse.recordIndex);
    if(sliceAPI)return sliceAPI;
    const debugTag=enumDebugInfo(tokens,resolveUse.recordIndex);
    if(debugTag)return debugTag;
    const debugImpl=backendDebugInfo(tokens,resolveUse.recordIndex,!!resolveUse.cfg?.has("feature=master"),resolveUse.compatPath??compatPath);
    if(debugImpl)return debugImpl;
    const attrPolicy=backendAttributes(tokens,resolveUse.recordIndex,!!resolveUse.cfg?.has("feature=master"));
    if(attrPolicy)return attrPolicy;
    const calleePolicy=backendCallee(tokens,resolveUse.recordIndex,!!resolveUse.cfg?.has("feature=master"),resolveUse.compatPath??compatPath);
    if(calleePolicy)return calleePolicy;
    const symbolsGcc=gccSymbols(tokens,resolveUse.recordIndex,resolveUse.cfg??new Set(),resolveUse.compatPath??compatPath);
    if(symbolsGcc)return symbolsGcc;
    const builtins=builtinMethods(tokens,resolveUse.recordIndex,resolveUse.compatPath??compatPath,!!resolveUse.cfg?.has("debug_assertions"));
    if(builtins)return builtins;
    const constOwner=constContext(tokens,resolveUse.recordIndex);
    if(constOwner)return constOwner;
    const valueVisitor=valueWalk(tokens,resolveUse.recordIndex);
    if(valueVisitor)return valueVisitor;
    const machine=machineCalls(tokens,resolveUse.recordIndex);
    if(machine)return machine;
    const counterBodies=counterTerms(tokens,resolveUse.recordIndex);
    if(counterBodies)return counterBodies;
    const pads=landingPads(tokens,resolveUse.recordIndex);
    if(pads)return pads;
    const liveOutput=genKill(tokens,resolveUse.recordIndex);
    if(liveOutput)return liveOutput;
    const zstOutput=zstRewrites(tokens,resolveUse.recordIndex);
    if(zstOutput)return zstOutput;
    const orderedOperands=operandOrdering(tokens,resolveUse.recordIndex);
    if(orderedOperands)return orderedOperands;
    const instanceWalk=instanceVisitor(tokens,resolveUse.recordIndex);
    if(instanceWalk)return instanceWalk;
    const builtPointers=pointerBuilder(tokens,resolveUse.recordIndex);
    if(builtPointers)return builtPointers;
    const pointerOutput=pointerChecks(tokens,resolveUse.recordIndex);
    if(pointerOutput)return pointerOutput;
    const usageOutput=paramUsage(tokens,resolveUse.recordIndex);
    if(usageOutput)return usageOutput;
    const variantOutput=switchVariants(tokens,resolveUse.recordIndex);
    if(variantOutput)return variantOutput;
    const tailCopiesOutput=tailCopies(tokens,resolveUse.recordIndex);
    if(tailCopiesOutput)return tailCopiesOutput;
    const allocator=allocatorBridge(tokens,resolveUse.recordIndex);
    if(allocator)return allocator;
    const allocationOutput=allocationRead(tokens,resolveUse.recordIndex);
    if(allocationOutput)return allocationOutput;
    const machineOutput=machineQuery(tokens,resolveUse.recordIndex);
    if(machineOutput)return machineOutput;
    const unwindOutput=unwindPass(tokens,resolveUse.recordIndex);
    if(unwindOutput)return unwindOutput;
    const ffi=ffiQueries(tokens,resolveUse.recordIndex);
    if(ffi)return ffi;
    const prune=branchRemoval(tokens,resolveUse.recordIndex);
    if(prune)return prune;
    const rewriteDrop=dropRewrite(tokens,resolveUse.recordIndex);
    if(rewriteDrop)return rewriteDrop;
    const liveDrop=dropVisitor(tokens,resolveUse.recordIndex);
    if(liveDrop)return liveDrop;
    const restriction=fieldRestriction(tokens,resolveUse.recordIndex);
    if(restriction)return restriction;
    const pruned=pruneReturnEdges(tokens,resolveUse.recordIndex);
    if(pruned)return pruned;
    const gathered=requiredValues(tokens,resolveUse.recordIndex);
    if(gathered)return gathered;
    const collected=collectItemsPass(tokens,resolveUse.recordIndex);
    if(collected)return collected;
    const mutations=mutationLint(tokens,resolveUse.recordIndex);
    if(mutations)return mutations;
    const costs=costVisitors(tokens,resolveUse.recordIndex);
    if(costs)return costs;
    const permutation=permutationPasses(tokens,resolveUse.recordIndex);
    if(permutation)return permutation;
    const fields=boxFields(tokens,resolveUse.recordIndex);
    if(fields)return fields;
    const slots=localSlots(tokens,resolveUse.recordIndex);
    if(slots)return slots;
    const derefs=derefPass(tokens,resolveUse.recordIndex);
    if(derefs)return derefs;
    const drops=dropMoves(tokens,resolveUse.recordIndex);
    if(drops)return drops;
    const guards=callEdges(tokens,resolveUse.recordIndex);
    if(guards)return guards;
    const assign=patchAssignments(tokens,resolveUse.recordIndex);
    if(assign)return assign;
    const rewrite=patchBranches(tokens,resolveUse.recordIndex);
    if(rewrite)return rewrite;
    const edits=patchQueue(tokens,resolveUse.recordIndex,resolveUse.cfg?.has("debug_assertions")??true);
    if(edits)return edits;
    const mutWalk=mutableVisitorPass(tokens,resolveUse.recordIndex);
    if(mutWalk)return mutWalk;
    const cleaned=cleanupPass(tokens,resolveUse.recordIndex);
    if(cleaned)return cleaned;
    const folded=indexFold(tokens,resolveUse.recordIndex);
    if(folded)return folded;
    const indexVisitor=indexedVisitor(tokens,resolveUse.recordIndex);
    if(indexVisitor)return indexVisitor;
    const selected=selectingVisitor(tokens,resolveUse.recordIndex);
    if(selected)return selected;
    const slice=sliceIterator(tokens,resolveUse.recordIndex);
    if(slice)return slice;
    const sequence=recordSequences(tokens,resolveUse.recordIndex);
    if(sequence)return sequence;
    const local=localEffects(tokens,resolveUse.recordIndex);
    if(local)return local;
    const direction=analysisDirection(tokens,resolveUse.recordIndex);
    if(direction)return direction;
    const record=analysisRecord(tokens,resolveUse.recordIndex);
    if(record)return record;
    const cursor=analysisCursor(tokens,resolveUse.recordIndex);
    if(cursor)return cursor;
    const analysis=analysisVisitor(tokens,resolveUse.recordIndex);
    if(analysis)return analysis;
    const visitor=filterVisitor(tokens,resolveUse.recordIndex);
    if(visitor)return visitor;
    const lateQueries=lateFunctions(tokens,resolveUse.recordIndex);
    if(lateQueries)return lateQueries;
    const writer=drawingWriters(tokens,resolveUse.recordIndex);
    if(writer)return writer;
    const drawing=drawingFunctions(tokens,resolveUse.recordIndex);
    if(drawing)return drawing;
    const paired=choicePairs(tokens,resolveUse.recordIndex);
    if(paired)return paired;
    const factory=scalarProduct(tokens,resolveUse.recordIndex);
    if(factory)return factory;
    const methods=receiverModule(tokens,resolveUse.recordIndex,resolveUse.cfg?.has("debug_assertions"));
    if(methods)return methods;
    const matches=payloadMatches(tokens,resolveUse.recordIndex);
    if(matches)return matches;
    const inputs=inputModule(tokens,resolveUse.recordIndex,resolveUse.cfg?.has("debug_assertions"));
    if(inputs)return inputs;
    const set=flagSetModule(tokens,resolveUse,resolveUse.compatPath??compatPath);
    if(set)return set;
    const flags=flagRecords(tokens,resolveUse,resolveUse.compatPath??compatPath);
    if(flags)return flags;
    const data=localInputModule(tokens,resolveUse,resolveUse.compatPath??compatPath);
    if(data)return data;
    const host=hostModule(tokens,resolveUse.recordIndex,resolveUse.cfg);
    if(host)return host;
    const formatted=formattedEnum(tokens,resolveUse,resolveUse.compatPath??compatPath);
    if(formatted)return formatted;
    const queries=lookupMethods(tokens,resolveUse.recordIndex,resolveUse.compatPath??compatPath);
    if(queries)return queries;
    const checks=lookupChecks(tokens,resolveUse.recordIndex,resolveUse.compatPath??compatPath);
    if(checks)return checks;
    const hints=typeHints(tokens,resolveUse);
    if(hints)return hints;
    const steps=autoderefSteps(tokens,resolveUse);
    if(steps)return steps;
    const outliveImpl=componentCollector(tokens,resolveUse);
    if(outliveImpl)return outliveImpl;
    const requiredMap=requiredClauses(tokens,resolveUse);
    if(requiredMap)return requiredMap;
    const clauseMap=boundClauses(tokens,resolveUse);
    if(clauseMap)return clauseMap;
    const selectedOps=selectionOps(tokens,resolveUse);
    if(selectedOps)return selectedOps;
    const cells=enumCells(tokens,resolveUse);
    if(cells)return cells;
    const pairedEnums=pairEnums(tokens,resolveUse);
    if(pairedEnums)return pairedEnums;
    const printing=traitPrint(tokens,resolveUse);
    if(printing)return printing;
    const tracked=trackedMap(tokens,resolveUse);
    if(tracked)return tracked;
    const evaluationStack=solverStack(tokens,resolveUse);
    if(evaluationStack)return evaluationStack;
    const globalCache=solverCache(tokens,resolveUse);
    if(globalCache)return globalCache;
    const undoStorage=snapshotStorage(tokens,resolveUse);
    if(undoStorage)return undoStorage;
    const cacheStorage=delayedStorage(tokens,resolveUse);
    if(cacheStorage)return cacheStorage;
    const maximum=universeBounds(tokens,resolveUse.recordIndex);
    if(maximum)return maximum;
    const typeStack=typeWalker(tokens,resolveUse.recordIndex);
    if(typeStack)return typeStack;
    const engines=traitEngines(tokens,resolveUse.recordIndex);
    if(engines)return engines;
    const relocate=vectorRelocation(tokens,resolveUse.recordIndex);
    if(relocate)return relocate;
    const pointerTable=pointerTables(tokens,resolveUse);
    if(pointerTable)return pointerTable;
    const sequences=sliceRecords(tokens,resolveUse);
    if(sequences)return sequences;
    const queryRecords=queryData(tokens,resolveUse);
    if(queryRecords)return queryRecords;
    const recursive=recursiveChoices(tokens,resolveUse);
    if(recursive)return recursive;
    const formats=formatRecords(tokens,resolveUse);
    if(formats)return formats;
    const layouts=layoutQuery(tokens,resolveUse);
    if(layouts)return layouts;
    const constFamily=constVariants(tokens,resolveUse);
    if(constFamily)return constFamily;
    const hashed=hashedVariants(tokens,resolveUse);
    if(hashed)return hashed;
    const adjustments=borrowKinds(tokens,resolveUse);
    if(adjustments)return adjustments;
    const canonical=canonicalFolders(tokens,resolveUse);
    if(canonical)return canonical;
    const constantFold=constantFolders(tokens,resolveUse);
    if(constantFold)return constantFold;
    const erasure=folderErasure(tokens,resolveUse.recordIndex);
    if(erasure)return erasure;
    const folds=inferFolders(tokens,resolveUse.recordIndex);
    if(folds)return folds;
    const edges=constraintEdges(tokens,resolveUse.recordIndex);
    if(edges)return edges;
    const relations=regionRelations(tokens,resolveUse.recordIndex);
    if(relations)return relations;
    const normalize=normalizationProvider(tokens,resolveUse.recordIndex,resolveUse.cfg?.has("debug_assertions")??true);
    if(normalize)return normalize;
    const aggregate=queryAggregate(tokens,resolveUse.recordIndex);
    if(aggregate)return aggregate;
    const attribute=attrExpansion(tokens,resolveUse.recordIndex);
    if(attribute)return attribute;
    const parser=parserExpansion(tokens,resolveUse.recordIndex);
    if(parser)return parser;
    const editions=editionExpansion(tokens,resolveUse.recordIndex);
    if(editions)return editions;
    const commandAttrs=commandAttributes(tokens,resolveUse.recordIndex);
    if(commandAttrs)return commandAttrs;
    const parseBranch=branchParser(tokens,resolveUse.recordIndex);
    if(parseBranch)return parseBranch;
    const select=selectParser(tokens,resolveUse.recordIndex);
    if(select)return select;
    const config=configMacro(tokens,resolveUse.recordIndex);
    if(config)return config;
    const diagnosticMacro=diagnosticExpansion(tokens,resolveUse.recordIndex);
    if(diagnosticMacro)return diagnosticMacro;
    const expansion=expansionMatch(tokens,resolveUse.recordIndex);
    if(expansion)return expansion;
    const builder=visitorQuery(tokens,resolveUse.recordIndex);
    if(builder)return builder;
    const solved=solveQuery(tokens,resolveUse.recordIndex);
    if(solved)return solved;
    const tupleDebug=debugVariants(tokens,resolveUse);
    if(tupleDebug)return tupleDebug;
    const conditions=variantConditions(tokens,resolveUse);
    if(conditions)return conditions;
    const delegates=fieldDelegates(tokens,resolveUse);
    if(delegates)return delegates;
    const symbolMethods=symbolEnums(tokens,resolveUse);
    if(symbolMethods)return symbolMethods;
    const trivial=trivialImpls(tokens,resolveUse.recordIndex);
    if(trivial)return trivial;
    const visitAdapters=visitImpls(tokens,resolveUse.recordIndex);
    if(visitAdapters)return visitAdapters;
    const results=visitResults(source,tokens,resolveUse.recordIndex);
    if(results)return results;
    const enumTables=enumLookup(tokens,resolveUse);
    if(enumTables)return enumTables;
    const selection=resultTables(tokens,resolveUse);
    if(selection)return selection;
    const enumFrom=variantFrom(tokens,resolveUse.recordIndex);
    if(enumFrom)return enumFrom;
    const scoped=scopedContext(tokens,resolveUse.recordIndex);
    if(scoped)return scoped;
    const contextual=contextFormat(tokens,resolveUse.recordIndex);
    if(contextual)return contextual;
    const terms=termQuery(tokens,resolveUse.recordIndex);
    if(terms)return terms;
    const dump=varianceQuery(tokens,resolveUse.recordIndex,resolveUse.compatPath??compatPath);
    if(dump)return dump;
    const notes=queryNotes(tokens,resolveUse.recordIndex,resolveUse.compatPath??compatPath);
    if(notes)return notes;
    const pairQueries=tableQueries(tokens,resolveUse.recordIndex,resolveUse.compatPath??compatPath);
    if(pairQueries)return pairQueries;
    const defaults=defaultTables(tokens,resolveUse);
    if(defaults)return defaults;
    const chain=queryChain(tokens,resolveUse.recordIndex,resolveUse.compatPath??compatPath);
    if(chain)return chain;
    const unused=unusedItems(tokens,resolveUse.recordIndex,resolveUse.cfg?.has("debug_assertions")??true);
    if(unused)return unused;
    const expected=queryExpectations(tokens,resolveUse.recordIndex,resolveUse.compatPath??compatPath);
    if(expected)return expected;
    const lint=lintPass(tokens,resolveUse.recordIndex,resolveUse.compatPath??compatPath,resolveUse);
    if(lint)return lint;
    const statics=staticRecords(tokens,resolveUse.recordIndex,resolveUse.compatPath??compatPath);
    if(statics)return statics;
    const array=recordArray(tokens,resolveUse.recordIndex,resolveUse);
    if(array)return array;
    const traversalOutput=traversal(tokens,resolveUse.recordIndex);
    if(traversalOutput)return traversalOutput;
    const linked=linkedModule(tokens,resolveUse);
    if(linked)return linked;
    const ordered=orderedModule(tokens,resolveUse);
    if(ordered)return ordered;
    const reduced=reductions(tokens,resolveUse);
    if(reduced)return reduced;
    const constOutput=indexedConst(tokens,resolveUse.recordIndex);
    if(constOutput)return constOutput;
    const view=collectionView(tokens,resolveUse);
    if(view)return view;
    const collection=collectionRecord(tokens,resolveUse.recordIndex);
    if(collection)return collection;
    const indexed=indexedRecords(tokens,resolveUse);
    if(indexed)return indexed;
    const derived=derivedData(tokens,resolveUse,source);
    if(derived)return derived;
    const associated=associatedImpl(tokens,resolveUse.recordIndex,resolveUse.compatPath??compatPath);
    if(associated)return associated;
    const bound=boundImpl(tokens,resolveUse.recordIndex);
    if(bound)return bound;
    const indices=sliceIndices(tokens,resolveUse.recordIndex,resolveUse.cfg??hostCfg());
    if(indices)return indices;
    const scalar=scalarTrait(tokens,resolveUse.recordIndex,resolveUse.cfg?.has("debug_assertions")??true);
    if(scalar)return scalar;
    const symbols=symbolTable(tokens,resolveUse.recordIndex);
    if(symbols)return symbols;
    const tables=recordTable(tokens,resolveUse.recordIndex);
    if(tables)return tables;
    const numeral=radixModule(tokens,resolveUse);
    if(numeral)return numeral;
    const numbers=numericRecords(tokens,resolveUse.recordIndex);
    if(numbers)return numbers;
    const records=recordModule(tokens,resolveUse.recordIndex);
    if(records)return records;
    const tablesOfMethods=methodTables(tokens,resolveUse.recordIndex);
    if(tablesOfMethods)return tablesOfMethods;
    const inherent=inherentBodies(tokens,resolveUse.recordIndex,resolveUse.cfg?.has("debug_assertions"));
    if(inherent)return inherent;
  }
  const records=cRecords(tokens,resolveUse.compatPath ?? compatPath);
  if (records) return records.ts;
  const table=resolveUse.constantTable && constantTable(tokens);
  if (table) return resolveUse.constantTable!(table);
  const checked=resolveUse.checkedConstants && checkedConstants(tokens);
  if (checked) return resolveUse.checkedConstants!(checked);
  const plan=resolveUse.providerTypes && providerModule(tokens);
  if (plan) return resolveUse.providerTypes!(plan)+"\n\n"+plan.body;
  const hoisted: string[] = [];
  const contents = renderItems(inlineForward(tokens,resolveUse), resolveUse.compatPath ?? compatPath, resolveUse, [], hoisted, new Set(), source, undefined, declarations, concrete,virtuals);
  const output=[...hoisted,contents].join("\n");
  if(inactive)throw new InactiveCfgError(similarity(source,output));
  // A final call needs no separator at EOF. Only omit one if the resulting
  // JavaScript is identical and the shorter form passes the ordinary gate.
  if(output.endsWith(");\n") && similarity(source,output)<0.6){
    const candidate=output.slice(0,-2)+"\n";
    if(similarity(source,candidate)>=0.6){
      const bun=new Bun.Transpiler({loader:"ts",trimUnusedImports:true});
      if(bun.transformSync(candidate)===bun.transformSync(output))return candidate;
    }
  }
  // Shared block imports can dominate a short module. Keep the Rust alias
  // when possible, then try native boolean signatures with identical JS.
  if (hoisted.length && contents.includes("type bool = boolean;") && similarity(source,output)<0.6) {
    const native=output.replace(/^type bool = boolean;\n/m,"")
      .replace(/^export function \w+\([^)]*\): [\w.$]+ \{/gm,head=>head.replace(/: bool\b/g,": boolean"));
    if (!/\bbool\b/.test(native)) {
      const bun=new Bun.Transpiler({loader:"ts",trimUnusedImports:true});
      // A return immediately before the closing brace needs no separator.
      const tail=native.replace(/^( +return [\w$.]+);(?=\n *\})/gm,"$1");
      for (const candidate of [native,tail]) {
        if (similarity(source,candidate)>=0.6 && bun.transformSync(candidate)===bun.transformSync(output))
          return candidate;
      }
    }
  }
  return output;
}

// Rebuild the type-only contract without publishing imports for another file.
export function matchesTraitType(ts:string,trait:string[],uses:Use[],resolver:ResolveUse) {
  const {standardBound,standardPrelude,implicitType,regionType,enumLayout}=resolver;
  const check:ResolveUse=Object.assign(()=>[],{standardBound,standardPrelude,implicitType,regionType,enumLayout});
  const prefix:string[]=[];
  for (const u of uses) {
    if (u.glob || u.vis || u.local==="_" || !trait.includes(u.local)) continue;
    prefix.push("use",...rustTokens(u.path.join("::")),"as",u.local,";");
  }
  const rendered=renderItems([...prefix,"pub",...trait],"@rc2ts/compat",check,[],[],new Set());
  const start=rendered.indexOf("export type ");
  if (start<0) return false;
  const lines=(text:string)=>text.split("\n").filter(line=>!line.trimStart().startsWith("//"));
  const output=lines(ts);
  for (const line of rendered.slice(0,start).split("\n")) {
    if (line.startsWith("import type ") && !output.includes(line) && !output.includes(line.replace("import type ","import "))) return false;
  }
  return ("\n"+output.join("\n")+"\n").includes("\n"+lines(rendered.slice(start)).join("\n").trim()+"\n");
}

function renderItems(tokens: string[], compatPath: string, resolveUse: ResolveUse,
                     nested: string[], hoisted: string[], imports: Set<string>, source?: string, parent?:Directives, partialMethods?: ReadonlySet<string>, concrete?:ReadonlySet<string>,virtuals?:import("./program-args").ProgramRuntime,
                     owned?:ReadonlyMap<string,import("./diagnostic-builder").Owned>): string {
  const input=tokens;
  if (tokens.includes("macro_rules")) tokens=expandUseMacros(tokens,resolveUse.cfg ?? hostCfg());
  let pos = 0;
  const peek = () => tokens[pos];
  const take = (s: string) => {
    if (peek() !== s) return false;
    pos++;
    return true;
  };
  function expect(s: string) {
    if (!take(s)) throw new SyntaxError(`預期 ${s}，讀到 ${peek() ?? "檔案結尾"}`);
  }
  function ident(): string {
    if (!/^[a-zA-Z_]\w*$/.test(peek() ?? "")) throw new SyntaxError("預期識別字");
    return tokens[pos++];
  }

  const prelude = new Set<string>();
  // Give nested tagged payloads a stable class for instanceof narrowing.
  // Keep flat variants as ordinary tagged objects.
  let nominalPayloads=Boolean(partialMethods);
  const nestedPayloads=new Set<string>();
  const payloadOrder=new Map<string,string[]>();
  const iterators = new Set<string>();
  const {layouts,variants,arities,multi,recordVariants,direct,imported,bindings,localTypes,traitNames,regionAliases,recordParameters,unitStructs,stringItems,uses,signatures} = enumLayouts(tokens);
  // Rust permits references to an index before the invocation declaring it.
  // Discover at module depth only and defer provider writes until parsing succeeds.
  type LocalIndex=NonNullable<ReturnType<NonNullable<ResolveUse["localIndex"]>>>;
  const indexCalls=new Map<number,{end:number;index:LocalIndex}>();
  const localIndexes=new Map<string,LocalIndex>();
  const emittedIndexConstants=new Set<string>();
  if (!nested.length && resolveUse.localIndex) for (let i=0;i<tokens.length;i++) {
    if (["(","[","{"].includes(tokens[i])) {
      const end=groupEnd(tokens,i);
      if (tokens[i]==="{" && tokens[i-1]==="!" && i>=2) {
        let start=i-2;
        while (start>=2 && tokens[start-1]==="::") start-=2;
        const path=tokens.slice(start,i-1).filter(t=>t!=="::");
        const index=resolveUse.localIndex(path,tokens.slice(i+1,end-1).filter(t=>!t.startsWith("//")));
        if (index) {
          for (const id of [index.name,...index.constants.keys()]) {
            if (bindings.has(id)) throw new SyntaxError("重複名稱 "+id);
            bindings.add(id);
          }
          localTypes.add(index.name);
          localIndexes.set(index.name,index);
          indexCalls.set(start,{end,index});
        }
      }
      i=end-1;
    }
  }
  function indexMembers(name:string) {
    const local=localIndexes.get(name);
    if (local) return local.associated;
    const binding=uses.find(u=>!u.glob && u.local===name);
    if (!binding && (bindings.has(name) || !privateGlobs.length || typeParams.has(name))) return;
    const members=resolveUse.indexType?.(name,binding,privateGlobs);
    if (members && !binding) globReferences.add(name);
    return members;
  }
  const payloadTypes=new Set<string>();
  const receiverTypes=new Set<string>();
  const receiverMethods=new Map<string,Set<string>>();
  const erasedPositions=new Set<number>();
  const fieldReads=new Map<string,Set<string>>();
  const lifetimeUses=new Map<string,Set<number>>();
  const typeUses=new Map<string,Set<number>>();
  const typeParams=new Set<string>();
  let aliasBody=false;
  const enumTypes=new Map<string,string>();
  const locals = new Set<string>();
  const paramsByName = new Map<string, string>();
  const items: string[] = [];
  if(virtuals)for(const reader of virtuals.readers.values()){
    const result=reader.result==="&str"?"str":reader.result;
    signatures.set(reader.symbol,{params:["usize",result],result,emit:([index,fallback])=>{
      return argumentCall(result,index,fallback);
    }});
  }
  if(virtuals?.readers.size)items.push(argumentPrelude);
  const implicit=new Map<string,Use>();
  const packageNamespaces=new Map<string,string>();
  const globReferences=new Set<string>();
  const frames: Directives["uses"][] = [];
  function qualified(parts:string[],asType:boolean,recordField=false) {
    const binding=uses.find(u=>!u.glob && u.local===parts[0]);
    const resolved=resolveUse.qualified?.(parts,nested,asType,frames,binding,recordField,aliasBody && inSignature);
    if (resolved?.binding) {
      const binding=resolved.binding;
      // A translated excerpt may include a use absent from the indexed
      // file. Only suppress an implicit import for the very same path.
      if (!binding.enumNamespace && directives.uses.some(u=>!u.glob && u.local===binding.local &&
          u.path.join("::")===binding.path.join("::"))) return resolved;
      const prior=implicit.get(binding.local);
      if (prior && prior.path.join("::")!==binding.path.join("::")) throw new BindingConflict("隱含匯入名稱衝突 "+binding.local);
      if (!binding.enumNamespace && binding.path.length>1 && binding.local.includes("__") && tokens.includes(binding.local))
        throw new BindingConflict("套件命名空間名稱衝突 "+binding.local);
      if (binding.enumNamespace && (bindings.has(binding.local) ||
          tokens.some((token,i)=>token===binding.local && tokens[i+1]!=="::")))
        throw new BindingConflict("列舉命名空間名稱衝突 "+binding.local);
      implicit.set(binding.enumNamespace ? binding.path.join("::") : binding.local,binding);
    }
    return resolved;
  }
  function segments():string[] {
    const parts=take("::") ? ["",ident()] : [ident()];
    while (take("::")) parts.push(ident());
    const root=parts[0];
    if (root && !paramsByName.has(root) &&
        !frames.some(frame=>blockVariants.get(frame)?.has(root) || frame.some(u=>u.local===root)))
      globReferences.add(root);
    return parts;
  }
  const typeGlobs=uses.filter(u=>u.glob);
  const privateGlobs=typeGlobs.filter(u=>!u.vis);
  const mixedGlobs=privateGlobs.length && !nested.length && uses.some(u=>u.selfImport && !u.vis);
  const implicitTypes=new Set<string>();
  function importedTypeName(name:string,trait=false) {
    if (implicitTypes.has(name)) return true;
    if (bindings.has(name)) return uses.some(u=>!u.glob && u.local===name);
    if (typeGlobs.length && resolveUse.globType?.(name,nested,typeGlobs)) return true;
    if (typeParams.has(name) || !/^[A-Za-z_]\w*$/.test(name)) return false;
    const binding=resolveUse.implicitType?.(name,nested,trait);
    if (!binding) return false;
    if (implicit.has(name)) throw new BindingConflict("隱含匯入名稱衝突 "+name);
    implicit.set(name,binding);
    implicitTypes.add(name);
    bindings.add(name);
    return true;
  }
  function typeArguments(name:string,expected?:number) {
    const args:string[]=[];
    const regions:string[]=[];
    const opened=take("<");
    if (opened) while (take("'")) {
      const region=ident();
      regions.push(region);
      if (!take(",")) {
        if (peek()!==">") throw new SyntaxError("無法確認生命週期參數 "+name);
        break;
      }
    }
    const lifetimes=regions.length;
    if ((expected!==undefined && lifetimes!==expected) || peek()==="'" && opened)
      throw new SyntaxError("無法確認套件生命週期參數 "+name);
    if (opened) {
      if (!lifetimes || peek()!==">") do {
        if (peek()==="'") throw new SyntaxError("生命週期參數必須在型別之前 "+name);
        args.push(type());
      } while (take(",") && peek()!==">");
      expect(">");
    }
    return {args,lifetimes,regions};
  }
  let inSignature=false;
  let associated:Set<string>|undefined;
  let standardSelf:{used:boolean;slots:Set<string>;dispatch?:boolean;plain?:boolean;associatedFn?:boolean}|undefined;
  let neverImpl=false;
  const simpleTraits=new Map<string,Map<string,string>>();
  const localBounds=new Set<string>();
  let associatedOwner="Self";
  const genericRecords=new Map<string,{regions:number;args:number}>();
  const choices=new Set<string>();
  function bindAssociated(base:string) {
    if (!uses.some(u=>!u.glob && u.local===base)) throw new SyntaxError("需要匯入父 trait "+base);
    directives.associated ??= new Map();
    associated=directives.associated.get(base) ?? new Set();
    directives.associated.set(base,associated);
    if (directives.associated.size>1 || bindings.has("Types") || bindings.has("Self"))
      throw new SyntaxError("關聯型別名稱衝突");
  }
  const regionsInScope=new Set<string>();
  const aliasArities=new Map<string,{regions:number;minimum:number;maximum:number}>();
  const aliasReferences:{name:string;regions:number;args:number}[]=[];
  let signatureRegions:Set<string>|undefined;
  let itemSignature=false;
  const signatureTypes=new Set<string>();
  const mutableTargets=new Set<string>();
  // The same type/lifetime scope covers the header, predicates and result.
  // Render after reading where predicates so constraints stay on the TS
  // type parameter, including bounds split across both Rust locations.
  function itemGenerics(record:boolean) {
    const {params,end}=parametersAt(tokens,pos);
    const {regions,types}=genericBindings(params);
    const bounds=new Map<string,string[]>();
    inSignature=itemSignature=true;
    signatureRegions=new Set();
    regionsInScope.clear();
    typeParams.clear();
    for(const region of regions)regionsInScope.add(region);
    for(const name of types)typeParams.add(name);
    function bound(name:string){
      if(!types.has(name))throw SyntaxError("未宣告的型別參數 "+name);
      const list=bounds.get(name)??[];
      do {
        const root=peek();
        if(!traitNames.has(root)&&!importedTypeName(root,true)&&tokens[pos+1]!=="::")
          throw SyntaxError("無法確認 trait 約束 "+root);
        const value=traitNames.has(root)&&tokens[pos+1]!=="<"?ident():type();
        if(!list.includes(value))list.push(value);
      }while(take("+"));
      bounds.set(name,list);
    }
    if(take("<")){
      for(let i=0;i<params.length;i++){
        if(take("'"))pos++;
        else{
          const name=identifierName(tokens[pos++]).normalize("NFC");
          if(take(":"))bound(name);
        }
        if(peek()===",")pos++;
      }
      expect(">");
      if(pos!==end||!params.length)throw SyntaxError("無效的泛型參數");
    }
    return {
      render(){
        if(take("where"))do{
          const name=identifierName(tokens[pos++]).normalize("NFC");
          expect(":");
          bound(name);
        }while(take(",")&&peek()!=="{");
        const args=[...regions].map(id=>"$"+id);
        for(const name of types){
          const list=bounds.get(name);
          args.push(name+(list?" extends "+list.join(" & "):""));
        }
        // A constraint is not a stored field.
        if(record){signatureRegions!.clear();signatureTypes.clear();}
        return args.length?"<"+args.join(", ")+">":"";
      },
      close(){
        inSignature=itemSignature=false;
        signatureTypes.clear();
        signatureRegions=undefined;
        regionsInScope.clear();
        typeParams.clear();
      }
    };
  }
  function regionParameters(defaults=false) {
    regionsInScope.clear();
    if (!take("<")) return "";
    do {
      expect("'");
      const id=ident();
      if (regionsInScope.has(id) || id==="static" || id==="_") throw new SyntaxError("無效的生命週期 "+id);
      regionsInScope.add(id);
    } while (take(",") && peek()!==">");
    expect(">");
    return "<"+[...regionsInScope].map(id=>"$"+id+(defaults ? " = unknown" : "")).join(", ")+">";
  }
  function withRegions(name:string,regions:string[],args:string[],required=false) {
    if (!required && !args.length && regions.every(id=>id==="_")) return name;
    const params=regions.map(id=>{
      if (!inSignature || id==="_" || id==="static") return "unknown";
      if (!regionsInScope.has(id)) throw new SyntaxError("未宣告的生命週期 "+id);
      signatureRegions?.add("$"+id);
      return "$"+id;
    });
    return name+"<"+[...params,...args].join(", ")+">";
  }
  function recordType(name:string,shape:{regions:number;types:number},regions:string[],args:string[]){
    if(regions.length&&regions.length!==shape.regions)throw new BindingConflict("無法確認結構生命週期 "+name);
    if(args.length!==shape.types)throw SyntaxError("結構泛型參數數量不符 "+name);
    // Only elided, anonymous and static uses need a placeholder. Keep
    // lifetime parameters required in the struct's own declaration.
    if(!shape.regions&&!args.length)return name;
    return withRegions(name,regions.length?regions:Array(shape.regions).fill("_"),args,true);
  }
  const factories=new Map<string,string>();
  let needsPair=false;
  type UnitTree=Map<string,UnitTree|string>;
  const units:UnitTree=new Map(),unitImports=new Map<string,string>();
  function unitNamespace(tree:UnitTree):string {
    return "{ "+[...tree].map(([key,value])=>key+": "+(typeof value==="string" ? value : unitNamespace(value))).join(", ")+" }";
  }
  const traitTypes=new Set<string>();
  let compositeDepth=0;
  let constLength:{name:string;used:boolean;imports:Set<string>}|undefined;
  const tupleFields=new Map<string,string[]>();
  const iteratorTuples=new Map<string,string[]>();
  const crateFields=new Map<string,string>();
  const sharedBytes=new Set<string>();
  let partialSignature = false;
  // A slice only has a representation behind a borrow or an owning
  // pointer. Arrays carry their length even inside another type.
  function arrayType(slice:boolean,shape?:{lengths:number[];scalar:string}):string{
    expect("[");
    compositeDepth++;
    const start=pos,nested=shape&&peek()==="[";
    const element=nested ? arrayType(false,shape) : type();
    if(shape&&!nested){
      if(pos!==start+1)throw SyntaxError("預期純量陣列元素");
      shape.scalar=tokens[start];
    }
    compositeDepth--;
    if(slice&&take("]"))return element.startsWith("readonly ") ? "readonly ("+element+")[]" : "readonly "+element+"[]";
    expect(";");
    const length=integerText(peek(),"usize");
    if(!length)throw SyntaxError("陣列長度需要可精確表示的 usize 常數");
    shape?.lengths.push(Number(length.replaceAll("_","")));
    pos++;
    expect("]");
    if(bindings.has("Fixed")||typeParams.has("Fixed")||importedTypeName("Fixed"))
      throw SyntaxError("陣列型別名稱衝突 Fixed");
    imports.add("type Fixed");
    return "Fixed<"+element+", "+length+">";
  }
  function type(context?:"implReceiver"|"recordField"|"result"|"ownedTuple"|"fixedElement"|"iteratorItem"): string {
    if (partialSignature && take("fn")) {
      expect("(");
      const argument = type();
      sequence(")", "->");
      return "(x: " + argument + ") => " + type();
    }
    if (partialSignature && peek() === "Result" && !bindings.has("Result")) {
      sequence("Result", "<");
      const ok = type();
      expect(",");
      const err = type();
      expect(">");
      prelude.add("type Option<T> = T | null;");
      return "{ is_ok(): boolean; ok(): Option<" + ok + ">; err(): Option<" + err + "> }";
    }
    if (peek()==="Box" && tokens[pos+1]==="<" && tokens[pos+2]==="[" &&
        !bindings.has("Box") && !typeParams.has("Box") && resolveUse.boxedSlice?.(nested) &&
        resolveUse.standardPrelude?.(nested,["Box"],privateGlobs)) {
      pos+=2;
      const element=arrayType(true);
      expect(">");
      if(!imports.has("Box"))imports.add("type Box");
      return "Box<"+element+">";
    }
    if (context==="recordField" && !nested.length && peek()==="Box" && tokens[pos+1]==="<" &&
        tokens[pos+2]==="dyn" && tokens[pos+4]===">" && !bindings.has("Box") && !typeParams.has("Box")) {
      const id=tokens[pos+3],binding=uses.find(u=>u.local===id && !u.glob && !u.vis);
      const input=binding && !typeParams.has(id) && tsName(id)===id && resolveUse.boxedInput?.(binding);
      if (!input || !resolveUse.standardPrelude?.(nested,["Box"],privateGlobs)) throw new SyntaxError("無法確認裝箱型別 "+id);
      sequence("Box","<","dyn");
      erasedPositions.add(pos);
      sequence(id,">");
      boundImports.add(id);
      boxedInputs.add(id);
      if (!imports.has("Box")) imports.add("type Box");
      const {name,spec}=input;
      prelude.add("import type { "+name+(name===id ? "" : " as "+id)+" } from "+JSON.stringify(spec)+";");
      return "Box<"+id+">";
    }
    if (inSignature && peek()==="Box" && tokens[pos+1]==="<" && !bindings.has("Box") && !typeParams.has("Box")) {
      sequence("Box","<");
      const dyn=take("dyn"),id=peek(),binding=uses.find(u=>u.local===id && !u.glob && !u.vis);
      if (!binding || tsName(id)!==id || resolveUse.standardIdentity?.(binding)!==(dyn ? "boxedAny" : "boxedTrait") ||
          !resolveUse.standardPrelude?.(nested,["Box"],privateGlobs)) throw new SyntaxError("無法確認裝箱型別 "+id);
      if (!imports.has("Box")) imports.add("type Box");
      if (dyn) {
        erasedPositions.add(pos);
        sequence(id,">");
        boundImports.add(id);
        imports.add("type Any"+(id==="Any" ? "" : " as "+id));
        return "Box<"+id+">";
      }
      const alias=type();
      expect(">");
      return "Box<"+alias+">";
    }
    if (standardSelf && take("Self")) {
      if (take("::")) {
        const slot=ident();
        standardSelf.slots.add(slot);
        return (standardSelf.associatedFn ? "Self" : "this")+'["'+slot+'"]';
      }
      if (standardSelf.dispatch) return standardSelf.associatedFn ? "Self" : "this";
      standardSelf.used=true;
      return "Self";
    }
    if (associated && take(associatedOwner)) {
      if (associatedOwner==="Self" && peek()!=="::") return "Self";
      expect("::");
      const member=ident();
      associated.add(member);
      return associatedOwner+'["'+member+'"]';
    }
    if (associated && peek()==="Option" && !bindings.has("Option") &&
        tokens.slice(pos,pos+5).join(" ")==="Option < & str >" && !bindings.has("str")) {
      pos+=5;
      return "string | null";
    }
    if (constLength && inSignature && take("[")) {
      const element=type("fixedElement");
      expect(";");
      if (peek()!==constLength.name) throw new SyntaxError("陣列長度需要宣告的常數 "+constLength.name);
      sequence(constLength.name,"]");
      constLength.used=true;
      constLength.imports.add("Fixed");
      return "Fixed<"+element+", "+constLength.name+">";
    }
    if (peek()==="[")return arrayType(false);
    if (take("(")) {
      if(take(")"))return "undefined";
      compositeDepth++;
      const first=type();
      if (take(")")) { compositeDepth--;return first; }
      expect(",");
      const fields=[first];
      while (!take(")")) {
        fields.push(type());
        if (!take(",")) { expect(")"); break; }
      }
      compositeDepth--;
      if (constLength && context==="fixedElement" && fields.length===2) {
        constLength.imports.add("Pair");
        return "Pair<"+fields.join(", ")+">";
      }
      const ownedTuple=context==="ownedTuple";
      const tuple=(ownedTuple ? "[" : "readonly [")+fields.join(", ")+"]";
      if (itemSignature || ownedTuple || context==="iteratorItem") tupleFields.set(tuple,fields);
      return tuple;
    }
    if (take("impl")) {
      const member=tokens[pos+1]==="::";
      const open=pos+(member ? 3 : 1);
      if (inSignature && !nested.length && tokens[open]==="<" && tokens[open+1]==="Item" &&
          (peek()!=="Iterator" || bindings.has("Iterator"))) {
        erasedPositions.add(pos);
        const root=ident(),matches=uses.filter(u=>!u.glob && u.local===root);
        const path=[root];
        if (take("::")) { erasedPositions.add(pos); path.push(ident()); }
        const binding=matches[0];
        const ref=matches.length<2 && !binding?.vis && !privateGlobs.length && !typeParams.has(root) &&
          (binding || !bindings.has(root)) && resolveUse.standardBound?.(path,binding,"iterator");
        if (!ref || tsName(root)!==root) throw new SyntaxError("無法確認定長迭代器 "+path.join("::"));
        if (binding) boundImports.add(root);
        const name=path.join(".");
        const label=member ? "* as "+root : "{ "+ref.name+(name===ref.name ? "" : " as "+name)+" }";
        prelude.add("import type "+label+" from "+JSON.stringify(ref.spec)+";");
        sequence("<","Item","=");
        const tuple=type("iteratorItem"),fields=tupleFields.get(tuple);
        expect(">");
        if (!fields) throw new SyntaxError("需要定長迭代器元組");
        const result=name+"<"+tuple+">";
        iteratorTuples.set(result,fields);
        return result;
      }
      if (associated && !bindings.has("FnOnce") && take("FnOnce")) {
        sequence("(","&","mut","Self",")","->");
        return "(self: Self) => "+type();
      }
      if (take("FnMut")) {
        expect("(");
        const arg = type();
        sequence(")", "->");
        return `(c: ${arg}) => ${type()}`;
      }
      for (const token of ["Iterator", "<", "Item", "="]) expect(token);
      const item = type();
      expect(">");
      imports.add("type FromFn");
      return `FromFn<${item}>`;
    }
    if (take("&")) {
      let borrowRegion:string|undefined;
      if (take("'")) {
        const region=ident();
        if (region!=="_" && region!=="static") borrowRegion=region;
        if (context==="implReceiver" && borrowRegion) {
          if (!regionsInScope.has(region)) throw new SyntaxError("未宣告的生命週期 "+region);
          if (peek()==="str" && !bindings.has("str") && resolveUse.primitiveStr?.(nested)!==false) {
            pos++;
            imports.add("type str");
            return "str<$"+region+">";
          }
        }
        if ((itemSignature||aliasBody) && peek()==="str" && borrowRegion && !typeParams.has("str")) {
          if (!regionsInScope.has(region)) throw new SyntaxError("未宣告的生命週期 "+region);
          if (localTypes.has("str") || bindings.has("str") || resolveUse.primitiveStr?.(nested)===false)
            throw new SyntaxError("無法確認借用字串型別 str");
          pos++;
          signatureRegions!.add("$"+region);
          imports.add("type str");
          return "str<$"+region+">";
        }
        if ((aliasBody || itemSignature || contextImports && inSignature) && borrowRegion && !regionsInScope.has(region))
          throw new SyntaxError("未宣告的生命週期 "+region);
      }
      const localTarget=()=>(itemSignature||aliasBody)&&identifierToken(peek())&&(typeParams.has(identifierName(peek()).normalize("NFC"))||
        localTypes.has(peek())||/^(?:[ui](?:8|16|32|64|size)|bool|char|f32|f64)$/.test(peek()));
      const shared=(target:string)=>{
        if(!(itemSignature||aliasBody)||!borrowRegion)return target;
        if(bindings.has("ref")||typeParams.has("ref"))throw SyntaxError("借用型別名稱衝突 ref");
        signatureRegions!.add("$"+borrowRegion);
        imports.add("type ref");
        return "ref<"+target+", $"+borrowRegion+">";
      };
      if (constLength && inSignature && associated && peek()==="mut" && tokens[pos+1]==="Self" && tokens[pos+2]==="::") {
        expect("mut");
        constLength.imports.add("mut");
        return "mut<"+type()+">";
      }
      if (inSignature && associated && peek()==="mut" && tokens[pos+1]==="usize" &&
          !bindings.has("mut") && !bindings.has("usize")) {
        expect("mut");
        imports.add("type mut");
        return "mut<"+type()+">";
      }
      if (standardSelf?.plain && peek()==="mut" && tokens[pos+1]==="String" && !bindings.has("mut") &&
          !bindings.has("String") && resolveUse.standardPrelude?.(nested,["String"],privateGlobs)) {
        pos+=2;
        imports.add("type mut");
        return "mut<string>";
      }
      if ((inSignature || standardSelf?.dispatch || standardSelf?.plain) && take("mut")) {
        if (bindings.has("mut") || typeParams.has("mut") ||
            !(localTarget() || peek()==="::" || tokens[pos+1]==="::" || importedTypeName(peek())))
          throw new SyntaxError("未支援的可變借用 "+peek());
        if (borrowRegion && !regionsInScope.has(borrowRegion))
          throw new SyntaxError("未宣告的生命週期 "+borrowRegion);
        imports.add("type mut");
        const target=type(context==="recordField" ? context : undefined);
        if (!borrowRegion) {
          mutableTargets.add(target);
          return "mut<"+target+">";
        }
        signatureRegions?.add("$"+borrowRegion);
        return "mut<"+target+", $"+borrowRegion+">";
      }
      if (peek()==="[")return shared(arrayType(true));
      if (peek()==="(")return shared(type());
      if (inSignature && (localTarget() || (peek()==="Option" && !bindings.has("Option")) || (standardSelf && peek()==="Self"))) return shared(type());
      if (peek()!=="str" && peek()!=="mut" && (peek()==="::" || tokens[pos+1]==="::" || importedTypeName(peek()))) {
        return shared(type());
      }
      expect("str");
      if (inSignature && !bindings.has("str")) return "string";
      imports.add(context==="recordField" ? "type str" : "str");
      return "str";
    }
    if (peek()==="::" || tokens[pos+1]==="::") {
      const start=pos;
      const parts=segments();
      const ref=qualified(parts,true,context==="recordField"||itemSignature&&peek()==="<");
      if (!ref) throw new SyntaxError("需要模組解析器 "+parts.join("::"));
      if (ref.packageType) {
        const {spec,namespace,arity,crateModule}=ref.packageType;
        if (crateModule) {
          if (bindings.has("crate") || (crateFields.has(crateModule) && crateFields.get(crateModule)!==spec))
            throw new SyntaxError("crate 型別命名空間衝突 "+crateModule);
          crateFields.set(crateModule,spec);
        }
        // Qualified type members do not read same-named local values.
        for (let i=start;i<pos;i++) erasedPositions.add(i);
        if ((namespace && bindings.has(namespace)) || typeParams.has(namespace ?? parts[0])) throw new SyntaxError("套件型別名稱衝突 "+(namespace ?? parts[0]));
        const {args,regions}=typeArguments(parts.join("::"),ref.packageType.lifetimes);
        if (args.length<ref.packageType.minimum || args.length>arity) throw new BindingConflict("無法確認套件型別參數 "+parts.join("::"));
        if (namespace && !ref.packageType.compiler && regions.length && aliasBody) {
          const member=ref.packageType.qualified?.member??ref.name.slice(namespace.length+1);
          return withRegions("import("+JSON.stringify(spec)+")."+member,regions,args);
        }
        if (namespace) {
          const root=ref.packageType.qualified?.root()??spec;
          if (packageNamespaces.has(namespace) && packageNamespaces.get(namespace)!==root)
            throw new SyntaxError("套件型別命名空間衝突 "+namespace);
          packageNamespaces.set(namespace,root);
          prelude.add("import type * as "+namespace+" from "+JSON.stringify(root)+";");
        }
        if (regions.length && (inSignature || args.length)) return withRegions(ref.name,regions,args);
        return ref.name+(args.length ? "<"+args.join(", ")+">" : "");
      }
      if (ref.recordParams) {
        const {args,regions}=typeArguments(ref.name);
        return recordType(ref.name,ref.recordParams,regions,args);
      }
      if (ref.generic) {
        const {args,regions}=typeArguments(ref.name);
        if (args.length!==1 || regions.length) throw new SyntaxError("無法確認泛型列舉參數 "+ref.name);
        return ref.name+"<"+args[0]+">";
      }
      if (ref.layout==="tuple") imports.add("type Variant");
      const ty=ref.layout==="tuple" ? "Variant<typeof "+ref.name+">" : ref.layout==="payload" ? ref.name+"Value" : ref.name;
      if (ref.layout) layouts.set(ref.name,ref.layout);
      enumTypes.set(ty,ref.name);
      return ty;
    }
    if (identifierToken(peek())&&typeParams.has(identifierName(peek()).normalize("NFC"))) {
      erasedPositions.add(pos);
      const param=identifierName(tokens[pos++]).normalize("NFC");
      if(itemSignature)signatureTypes.add(param);
      return param;
    }
    erasedPositions.add(pos);
    const name = ident();
    if (name===constLength?.name) throw new SyntaxError("常數不可用作型別 "+name);
    globReferences.add(name);
    if (!nested.length && peek()==="<" && tokens.slice(pos,pos+5).join(" ")==="< [ u8 ] >") {
      const binding=uses.find(u=>u.local===name && !u.glob && !u.vis);
      if (binding && resolveUse.standardIdentity?.(binding)==="sharedBytes") {
        if (tsName(name)!==name || bindings.has("u8") || !resolveUse.standardPrelude?.([],["u8"],privateGlobs))
          throw new SyntaxError("無法確認共享位元組型別 "+name);
        sequence("<","[","u8","]",">");
        sharedBytes.add(name);
        boundImports.add(name);
        imports.add("Arc"+(name==="Arc" ? "" : " as "+name));
        imports.add("type u8");
        return name+"<[u8]>";
      }
    }
    if (directives.vectorWrapper && name==="Vec" && !bindings.has(name) && !inSignature && !aliasBody &&
        resolveUse.standardPrelude?.(nested,[name],privateGlobs)) {
      expect("<");
      compositeDepth++;
      const element=type();
      compositeDepth--;
      expect(">");
      imports.add("Vec");
      return "Vec<"+element+">";
    }
    if (inSignature && name==="Result" && !bindings.has(name) && !bindings.has("String") &&
        resolveUse.stringResult?.(nested) && resolveUse.standardPrelude?.(nested,["Result","String"],privateGlobs)) {
      expect("<");
      const ok=type();
      sequence(",","String",">");
      imports.add("type Result");
      return "Result<"+ok+", string>";
    }
    if (context==="recordField" && name==="String" && !bindings.has(name) &&
        resolveUse.stringField?.(nested)) return "string";
    if ((recordMethodsActive || standardSelf?.dispatch || standardSelf?.plain ||
        (context==="recordField" && name==="Vec" && resolveUse.vectorField?.(nested))) &&
        ["String","Vec"].includes(name) && !bindings.has(name) &&
        resolveUse.standardPrelude?.(nested,[name],privateGlobs)) {
      if (name==="String") return "string";
      expect("<");
      const element=type();
      expect(">");
      imports.add("type Vec");
      return "Vec<"+element+">";
    }
    const importedType=importedTypeName(name);
    if (name==="str" && !bindings.has(name) && !importedType) {
      imports.add("str");
      return name;
    }
    if ((inSignature || aliasBody || compositeDepth || context==="recordField" || name==="i8") && !bindings.has(name) && !importedType && ["i8","i16","i32","i64","u128","f32","f64"].includes(name)) {
      imports.add("type "+name);
      return name;
    }
    const needsType=((inSignature || aliasBody) && !bindings.has(name)) || (compositeDepth && !localTypes.has(name));
    if (needsType && !importedType && !["u32","u8","u16","u64","usize","isize","bool","char","Option"].includes(name)) {
      throw new SyntaxError("無法解析型別 "+name);
    }
    if (name === "bool") prelude.add("type bool = boolean;");
    if (name === "char") prelude.add("type char = string;");
    if (name==="Chars" && !importedType && !bindings.has(name)) lifetime();
    if (!bindings.has(name) && ["u32", "u8", "u16", "u64", "usize", "isize", "Chars"].includes(name)) imports.add("type " + name);
    if (name === "Option" && !bindings.has(name)) {
      prelude.add("type Option<T> = T | null;");
      expect("<");
      const inner = type(associated && context==="result" ? "ownedTuple" : undefined);
      expect(">");
      return `Option<${inner}>`;
    }
    if (choices.has(name)) {
      const {args,regions}=typeArguments(name);
      if (args.length!==1 || regions.length) throw new SyntaxError("無法確認泛型列舉參數 "+name);
      return name+"<"+args[0]+">";
    }
    const record=recordParameters.get(name);
    if (record) {
      const {args,regions}=typeArguments(name);
      const ty=recordType(name,record,regions,args);
      const fields=recordFields.get(name),params=recordVariables.get(name);
      const members=payloadMembers.get(name);
      if((fields||members)&&params){
        const slots=regions.length?regions.map(id=>inSignature&&id!=="static"&&id!=="_"?"$"+id:"unknown"):
          Array(record.regions).fill("unknown");
        if(fields)recordInstances.set(ty,{name,positional:positionalRecords.has(name),fields:instantiateFields(fields,params,[...slots,...args],tupleFields)});
        if(members){
          const concrete=new Map<string,Payload>();
          for(const [variant,{kind,fields}] of members)
            concrete.set(variant,{kind,fields:instantiateFields(fields,params,[...slots,...args],tupleFields)});
          payloadInstances.set(ty,{name,members:concrete});
        }
      }
      return ty;
    }
    if (peek()==="<" && !importedType && !aliasBody && !(bindings.has(name) && tokens[pos+1]==="'"))
      throw new SyntaxError("未支援的泛型 "+name);
    const {args,lifetimes:lifetimeArg,regions}=typeArguments(name);
    if (regionAliases.has(name)) {
      // The definition may appear later in this module.
      aliasReferences.push({name,regions:lifetimeArg,args:args.length});
      return withRegions(name,regions,args,true);
    }
    const arity=genericRecords.get(name);
    if (arity!==undefined) {
      if (lifetimeArg!==arity.regions || args.length!==arity.args) throw new SyntaxError("無法確認列舉泛型參數 "+name);
      return withRegions(name+"Value",regions,args,true);
    }
    if (importedType) {
      if (inSignature) traitTypes.add(name);
      const lifetimes=lifetimeUses.get(name) ?? new Set<number>();
      lifetimes.add(lifetimeArg);
      lifetimeUses.set(name,lifetimes);
      const arities=typeUses.get(name) ?? new Set<number>();
      arities.add(args.length);
      typeUses.set(name,arities);
    }
    if (importedType && inSignature && (regions.length || args.length) && resolveUse.enumLayout?.(name,nested,true,uses)==="payload") {
      payloadTypes.add(name);
      return withRegions(name+"Value",regions,args,true);
    }
    if (importedType) {
      const shape=resolveUse.regionType?.(name,nested,regions,args.length,uses.find(u=>!u.glob && u.local===name));
      if(typeof shape==="object")return recordType(name,shape,regions,args);
      if(shape&&regions.length&&(inSignature||args.length))return withRegions(name,regions,args);
    }
    if (args.length) return name+"<"+args.join(", ")+">";
    if (!layouts.has(name) && resolveUse.enumLayout && uses.some(u=>u.glob || u.local===name)) {
      const layout=resolveUse.enumLayout(name,nested,inSignature,uses);
      if (layout) layouts.set(name,layout);
    }
    if (layouts.get(name)==="tuple") {
      imports.add("type Variant");
      const ty="Variant<typeof "+name+">";
      enumTypes.set(ty,name);
      return ty;
    }
    if(layouts.get(name)==="methods"){
      if(!nested.length&&uses.some(u=>!u.glob&&!u.vis&&u.local===name)){
        receiverTypes.add(name);
        return name;
      }
      payloadTypes.add(name);
      return name+"Value";
    }
    if (layouts.get(name)!=="payload") return name;
    payloadTypes.add(name);
    return name+"Value";
  }

  function unitVariants(name:string) {
    if (layouts.has(name)) return;
    return variants.get(name) ?? resolveUse.unitVariants?.(name,nested);
  }
  type VariantBinding={name:string;alias:string};
  const blockVariants=new WeakMap<Use[],Map<string,VariantBinding|null>>();
  function variantBinding(name:string):VariantBinding|undefined {
    for (const frame of frames) {
      if (frame.some(u=>u.local===name)) return;
      const locals=blockVariants.get(frame);
      if (!locals?.has(name)) continue;
      const bound=locals.get(name);
      if (!bound) throw new BindingConflict("萬用匯入名稱衝突 "+name);
      return bound;
    }
    if (!imported.has(name)) return;
    const owner=imported.get(name);
    if (!owner) throw new BindingConflict("萬用匯入名稱衝突 "+name);
    return {name:owner,alias:owner};
  }
  function variantOwner(name:string) {
    return variantBinding(name)?.alias;
  }
  const constructors=new Map<string,Map<string,CheckedConstructor>>();
  function checkedConstructor() {
    const name=peek(),method=tokens[pos+2];
    if (nested.length || tokens[pos+1]!=="::" || tokens[pos+3]!=="(") return;
    const binding=uses.find(u=>!u.glob && !u.vis && u.local===name);
    const ctor=binding && resolveUse.checkedConstructor?.(binding,method);
    if (!ctor) return;
    if (bindings.has("TryInto") || bindings.has("u64") || paramsByName.has(name) || locals.has(name) ||
        frames.some(frame=>frame.some(u=>u.glob || u.local===name))) throw new SyntaxError("建構方法名稱衝突 "+name);
    const raw=tokens[pos+4],value=integerText(raw,raw.endsWith("u64") ? "u64" : undefined);
    if (value===undefined || (!value.endsWith("n") && Number(value.replaceAll("_",""))>0x7fffffff))
      throw new SyntaxError("無法確認整數型別 "+raw);
    erasedPositions.add(pos);
    sequence(name,"::",method,"(",raw,")");
    const methods=constructors.get(name) ?? new Map<string,CheckedConstructor>();
    methods.set(method,ctor);
    constructors.set(name,methods);
    imports.add("u64");
    imports.add("type TryInto");
    return tsName(name)+"."+method+"("+value+")";
  }
  function flagValue() {
    const name=peek();
    if (nested.length || tokens[pos+1]!=="::") return;
    const binding=uses.find(u=>!u.glob && !u.vis && u.local===name);
    const members=binding && resolveUse.flags?.(binding)?.members;
    if (!members) return;
    if (paramsByName.has(name) || locals.has(name) || frames.some(frame=>frame.some(u=>u.glob || u.local===name)))
      throw new SyntaxError("旗標名稱被遮蔽 "+name);
    sequence(name,"::");
    const member=ident();
    if (member==="empty") sequence("(",")");
    else if (!members.has(member)) throw new SyntaxError("未匯出旗標 "+name+"::"+member);
    if (["(","::",".","["].includes(peek())) throw new SyntaxError("不支援的旗標存取 "+name);
    (directives.flagCalls ??= new Set()).add(name);
    return tsName(name)+"."+member+(member==="empty" ? "()" : "");
  }
  function flagContains(receiver:string,owner:string,shadowed:(name:string)=>boolean) {
    const binding=uses.find(u=>!u.glob && !u.vis && u.local===owner);
    const info=binding && resolveUse.flags?.(binding);
    if (!info) return;
    if (!info.contains || shadowed(owner) || shadowed("Flags") || bindings.has("Flags") ||
        frames.some(frame=>frame.some(u=>u.glob || u.local==="Flags")))
      throw new SyntaxError("無法確認旗標方法 "+owner+"::contains");
    expect("(");
    const mask=peek()===owner && flagValue();
    if (!mask) throw new SyntaxError("旗標引數型別不符 "+owner);
    take(",");
    expect(")");
    imports.add("Flags");
    return "Flags.contains("+tsName(receiver)+", "+mask+")";
  }
  function isSymbol(name:string) {
    const binding=uses.find(u=>!u.glob && !u.vis && u.local===name);
    return binding && resolveUse.isSymbol?.(binding);
  }
  function symbolConstant(expected?:string) {
    if (nested.length || tokens[pos+1]!=="::" || !resolveUse.symbolValue) return;
    const name=peek(),id=tokens[pos+2];
    const binding=uses.find(u=>!u.glob && !u.vis && u.local===name);
    if (!binding || tokens[pos+3]==="::") return;
    const value=resolveUse.symbolValue(binding,id);
    if (value===undefined) return;
    if (expected!==undefined && !isSymbol(expected)) throw new SyntaxError("符號型別不符 "+expected);
    if (expected===undefined && (paramsByName.has(name) || locals.has(name) ||
        frames.some(frame=>frame.some(u=>u.glob || u.local===name))))
      throw new SyntaxError("符號名稱被遮蔽 "+name);
    const symbols=directives.symbols ??= new Map();
    const group=symbols.get(name) ?? new Map<string,string>();
    group.set(id,value);
    symbols.set(name,group);
    pos+=3;
    return tsName(name)+"."+id;
  }
  function recordConstant(inFunction=true) {
    const name=peek();
    if (nested.length || tokens[pos+1]!=="::") return;
    const binding=uses.find(u=>!u.glob && !u.vis && u.local===name);
    if (!binding || !resolveUse.hasRecordConstants?.(binding)) return;
    if (inFunction && (paramsByName.has(name) || locals.has(name) || frames.some(frame=>frame.some(u=>u.glob || u.local===name))))
      throw new SyntaxError("結構常數名稱被遮蔽 "+name);
    sequence(name,"::");
    const member=ident();
    if (["(","::",".","["].includes(peek())) throw new SyntaxError("不支援的結構常數存取 "+name+"::"+member);
    const records=directives.recordConstants ??= new Map();
    const ids=records.get(name) ?? new Set<string>();
    ids.add(member);
    records.set(name,ids);
    return tsName(name)+"."+member;
  }
  function constructUnit(name:string) {
    if (peek()==="(") throw new SyntaxError("無欄位結構不接受呼叫 "+name);
    return "new "+name+"()";
  }
  const qualifiedStrings=new Set<number>();
  const staticArities=new Map<number,number>();
  function path(expression=false): string {
    const start=pos,parts=segments();
    if (parts.length>1) {
      const ref=qualified(parts,false);
      if (expression && ref?.stringValue) qualifiedStrings.add(start);
      if (expression && ref?.staticArity!==undefined) staticArities.set(start,ref.staticArity);
      if (expression && ref?.unitStruct) return constructUnit(ref.name);
      if (ref) return ref.name;
      return parts.map((part,i)=>i===parts.length-1 ? part : tsName(part)).join(".");
    }
    const first=parts[0], owner=variantOwner(first);
    if (expression && mixedGlobs && !owner && !bindings.has(first) && !paramsByName.has(first) &&
        !locals.has(first) && !frames.some(frame=>frame.length)) {
      const namespace=resolveUse.globConstant?.(first,uses);
      if (namespace) {
        if (paramsByName.has(namespace) || locals.has(namespace))
          throw new SyntaxError("常數模組名稱衝突 "+namespace);
        return namespace+"."+first;
      }
    }
    if (expression && !owner && !paramsByName.has(first) && !locals.has(first) &&
        (unitStructs.has(first) || resolveUse.unitValue?.(first,nested,uses,frames))) {
      return constructUnit(tsName(first));
    }
    return owner ? tsName(owner)+"."+first : tsName(first);
  }

  function callArgs(arity?:number): string {
    const args: string[] = [];
    while (!take(")")) {
      args.push(atom());
      if (!take(",")) {
        expect(")");
        break;
      }
    }
    if (arity!==undefined && args.length!==arity) throw new SyntaxError("關聯函式引數數量不符");
    return "(" + args.join(", ") + ")";
  }

  function atom(expected?:string): string {
    if (take("|")) {
      const arg = ident();
      expect("|");
      // One closure body per shorthand payload field keeps a single native
      // call target when two variants are passed to the same fn parameter.
      if (nominalPayloads && tokens[pos+1]==="{" && tokens[pos+2]===arg && tokens[pos+3]==="}") {
        const tag=path();
        sequence("{",arg,"}");
        if (arg==="tag") throw new SyntaxError("變體欄位與 tag 衝突");
        const factory="$make_"+arg;
        prelude.add(`function ${factory}<T extends number>(tag: T) { return <V>(${arg}: V) => ({ tag, ${arg} }); }`);
        return factory+"("+tag+")";
      }
      return arg + " => " + (tokens[pos + 1] === "{" ? "(" + taggedLiteral() + ")" : guard());
    }
    if (peek()==="matches" && tokens[pos+1]==="!") return matchesExpression();
    if (take("!")) return "!" + atom();
    if (peek()?.startsWith('"') && tokens[pos + 1] !== ".") return tokens[pos++];
    if (take('""')) {
      sequence(".", "chars", "(", ")");
      imports.add("str");
      return 'str("").chars()';
    }
    if (/^\d/.test(peek() ?? "")) {
      const raw=tokens[pos++];
      const literal=integerText(raw,raw.endsWith("u64") ? "u64" : raw.endsWith("usize") ? "usize" : undefined);
      if (literal===undefined) throw new SyntaxError("不支援的整數常值");
      return literal;
    }
    if (peek()?.startsWith("b'")) {
      const byte=tokens[pos++].slice(2,-1);
      if (/^[\x20-\x7e]$/.test(byte)) return String(byte.charCodeAt(0));
      if (/^\\x[\da-fA-F]{2}$/.test(byte)) return "0x"+byte.slice(2);
      const escaped:Record<string,number>={"\\n":10,"\\r":13,"\\t":9,"\\0":0,"\\\\":92,"\\'":39,'\\"':34};
      if (!Object.hasOwn(escaped,byte)) throw new SyntaxError("無效的 byte 常值");
      return String(escaped[byte]);
    }
    if (isChar(peek())) return character();
    if (tokens[pos+1]==="::" && tokens[pos+2]==="default" && tokens[pos+3]==="(" &&
        (uses.some(u=>!u.glob && !u.vis && u.local===peek()) ||
         (!bindings.has(peek()) && privateGlobs.length && resolveUse.globType?.(peek(),nested,privateGlobs)))) {
      const local=ident();
      if (nested.length || frames.some(frame=>frame.some(u=>u.glob || u.local===local)))
        throw new SyntaxError("預設方法匯入可能被遮蔽 "+local);
      sequence("::","default","(",")");
      globReferences.add(local);
      (directives.enumDefaults ??= new Set()).add(local);
      return tsName(local)+"$default()";
    }
    const constant=symbolConstant() ?? flagValue() ?? recordConstant();
    if (constant) return constant;
    const indexRoot=peek();
    const associated=tokens[pos+1]==="::" && !nested.length && indexMembers(indexRoot);
    if (associated) {
      const method=tokens[pos+2];
      const call=["from_u16","from_u32","from_usize"].includes(method);
      if ((!call && !["MAX_AS_U32","ZERO","MAX"].includes(method) && !associated.has(method)) ||
          call!==(tokens[pos+3]==="(") || tokens[pos+3]==="::" ||
          paramsByName.has(indexRoot) || locals.has(indexRoot) ||
          frames.some(frame=>frame.some(u=>u.glob || u.local===indexRoot)))
        throw new SyntaxError("無法確認索引成員 "+indexRoot+"::"+method);
      pos+=3;
      const member=tsName(indexRoot)+"."+method;
      if (!call) return member;
      expect("(");
      const argument=atom();
      take(",");
      expect(")");
      return member+"("+argument+")";
    }
    const start=pos,name=path(true);
    if (pos===start+3 && tokens[start+1]==="::" && peek()==="as" && tokens[pos+1]==="i8") {
      const owner=tokens[start],member=tokens[start+2];
      if (paramsByName.has(owner) || locals.has(owner) || typeParams.has("i8") || bindings.has("i8") ||
          frames.some(f=>f.some(u=>u.glob || u.local==="i8")) || !resolveUse.standardPrelude?.(nested,["i8"],privateGlobs))
        throw new SyntaxError("無法確認列舉轉型 "+name);
      const n=resolveUse.discriminant?.(owner,member,nested,uses,frames);
      if (n===undefined) throw new SyntaxError("無法確認列舉值 "+name);
      sequence("as","i8");
      imports.add("type i8");
      // TS assertions do not truncate. Preserve the cast only when exact.
      return n>=-128 && n<=127 ? name+" as i8" : "("+name+" << 24 >> 24)";
    }
    if (name === "None") return "null";
    if (name === "Some") {
      expect("(");
      const value = atom();
      expect(")");
      if (value === "null") throw new SyntaxError("不支援巢狀 Option");
      return value;
    }
    let value = name;
    const parts=name.split(".");
    const layout=peek()==="{" && !paramsByName.has(tokens[start]) && !locals.has(tokens[start]) &&
      resolveUse.recordLiteral?.(tokens.slice(start,pos).join("").split("::"),nested,uses,frames);
    if (layout) {
      expect("{");
      const fields:string[]=[],remaining=new Map(layout);
      while (!take("}")) {
        const field=ident(),type=remaining.get(field);
        if (!type) throw new SyntaxError("無效或重複的結構欄位 "+name+"."+field);
        remaining.delete(field);
        if (!take(":")) {
          if (!paramsByName.has(field) && !locals.has(field)) throw new SyntaxError("找不到同名變數 "+field);
          fields.push(field);
        } else if (/^[ui](8|16|32)$/.test(type) && (/^\d/.test(peek()) || peek()==="-")) {
          const signed=type.startsWith("i"),negative=take("-");
          const literal=integerText(tokens[pos++],signed ? undefined : type);
          const limit=2**(Number(type.slice(1))-(signed ? 1 : 0));
          if (literal===undefined || (negative && !signed) || Number(literal.replaceAll("_",""))>=limit+Number(negative))
            throw new SyntaxError("結構整數欄位超出範圍 "+field);
          fields.push(field+": "+(negative ? "-" : "")+literal);
        } else fields.push(field+": "+atom());
        if (!take(",")) { expect("}"); break; }
      }
      if (remaining.size) throw new SyntaxError("缺少結構欄位 "+[...remaining.keys()].join(", "));
      const literal="{ "+fields.join(", ")+" }";
      value=expected===name ? literal : "("+literal+" satisfies "+name+")";
    } else if (peek()==="{" && parts.length===2 && (variants.has(parts[0])
        ? layouts.get(parts[0])==="tuple" && recordVariants.has(name)
        : resolveUse.recordVariant?.(parts[0],parts[1],nested))) {
      expect("{");
      const fields=new Map<string,string>();
      while (!take("}")) {
        const field=ident();
        if (fields.has(field) || field==="__proto__") throw new SyntaxError("無效的變體欄位 "+field);
        fields.set(field,take(":") ? field+": "+atom() : field);
        if (!take(",")) { expect("}"); break; }
      }
      value+="({ "+[...fields.values()].join(", ")+" })";
    } else if (take("(")) {
      if (name === "memchr.memchr" && !bindings.has("memchr")) imports.add("memchr");
      if (!bindings.has("unicode_ident") && (name === "unicode_ident.is_xid_start" || name === "unicode_ident.is_xid_continue")) {
        imports.add("unicode_ident");
      }
      const arity=staticArities.get(start)??arities.get(name);
      if (arity===undefined && parts.length===2 && variants.get(parts[0])?.includes(parts[1]) &&
          layouts.get(parts[0])==="tuple") throw SyntaxError("不可呼叫非元組變體 "+name);
      value += callArgs(arity);
    }
    while (peek() === "." || peek() === "[") {
      if (take("[")) {
        if (!value.endsWith(".as_str()") && paramsByName.get(value) !== "&") {
          throw new SyntaxError("只支援字串的 UTF-8 切片");
        }
        const offset = atom();
        sequence("..", "]");
        imports.add("str");
        value = `str(${value}, ${offset})`;
        continue;
      }
      expect(".");
      const member = ident();
      const paramType=paramsByName.get(value);
      if(paramType&&(receiverTypes.has(paramType)||receiverMethods.has(paramType))){
        if(locals.has(value)||receiverMethods.has(paramType)&&!receiverMethods.get(paramType)!.has(member))
          throw SyntaxError("無法確認列舉方法 "+paramType+"::"+member);
        sequence("(",")");
        if(receiverTypes.has(paramType)){
          const reads=fieldReads.get(paramType)??new Set<string>();
          reads.add(member);
          fieldReads.set(paramType,reads);
        }
        value+="."+member+"()";
        continue;
      }
      if (paramType && !nested.length && ["as_u32","as_usize","index"].includes(member)) {
        if (indexMembers(paramType)) {
          if (locals.has(value) || paramsByName.has(paramType) || locals.has(paramType) ||
              frames.some(frame=>frame.some(u=>u.glob || u.local===paramType)))
            throw new SyntaxError("索引方法名稱被遮蔽 "+paramType);
          sequence("(",")");
          (directives.indexMethods ??= new Set()).add(paramType);
          value=tsName(paramType)+"."+member+"("+value+")";
          continue;
        }
      }
      if (member==="contains" && paramType && !nested.length && value===name) {
        const expr=flagContains(value,paramType,id=>locals.has(value) || locals.has(id) || paramsByName.has(id));
        if (expr) { value=expr; continue; }
      }
      if (member==="contains" && tokens[pos+1]==="&" && peek()==="(") {
        const element=resolveUse.sliceElement?.(name,nested,uses,frames);
        if (value!==name || paramType || locals.has(name) || !element || bindings.has(element))
          throw new SyntaxError("無法確認 contains 的字元切片或字串切片 "+value);
        sequence("(","&");
        let c:string;
        if (element==="char" && isChar(peek())) c=character();
        else if (element==="str" && peek()?.startsWith('"')) c=stringLiteral();
        else {
          c=ident();
          if (locals.has(c) || paramsByName.get(c)!==(element==="str" ? "&" : "char"))
            throw new SyntaxError("contains 需要 "+(element==="str" ? "&str" : "char"));
        }
        take(",");
        expect(")");
        value+=".includes("+c+")";
        continue;
      }
      if (paramType && value===name && !nested.length && peek()==="(" && tokens[pos+1]===")") {
        const binding=uses.find(u=>!u.vis && !u.glob && u.local===paramType);
        // Parameter types are resolved in the signature. A block use cannot
        // change the enum of an existing parameter, but a local can hide it.
        const globs=!bindings.has(paramType) && privateGlobs.length ? privateGlobs : undefined;
        const namespace=paramType.includes(".") ? paramType.split(".")[0] : undefined;
        if ((binding || globs || namespace) && resolveUse.unitVariants?.(paramType,nested,binding,globs)) {
          if (locals.has(value) || (namespace && (paramsByName.has(namespace) || locals.has(namespace))))
            throw new BindingConflict("列舉方法的匯入可能被遮蔽 "+paramType);
          sequence("(",")");
          const calls=directives.enumCalls ??= new Map<string,Set<string>>();
          const methods=calls.get(paramType) ?? new Set<string>();
          methods.add(member);
          calls.set(paramType,methods);
          value=tsName(paramType)+"$"+member+"("+value+")";
          continue;
        }
      }
      if (paramType && typeUses.has(paramType)) {
        const fields=fieldReads.get(paramType) ?? new Set<string>();
        fields.add(member);
        fieldReads.set(paramType,fields);
      }
      if (member === "is_ascii" || member === "is_emoji_char") {
        sequence("(", ")");
        if (member==="is_ascii") value="/^[\\x00-\\x7f]$/.test("+value+")";
        else {
          imports.add("UnicodeEmoji");
          value="UnicodeEmoji.is_emoji_char("+value+")";
        }
        continue;
      }
      if (member === "all" && !iterators.has(name)) throw new SyntaxError("預期字元迭代器");
      if ((member==="as_bytes" || member==="to_string") && value===name && !paramType && !locals.has(value) &&
          (qualifiedStrings.has(start) || stringItems.has(name) || resolveUse.stringValue?.(name,nested,uses,frames))) {
        if (member==="to_string") {
          sequence("(",")");
          continue;
        }
        if (bindings.has("str") || paramsByName.has("str") || locals.has("str") ||
            frames.some(frame=>frame.some(u=>u.local==="str" || u.glob)))
          throw new SyntaxError("str 名稱被遮蔽");
        sequence("(",")");
        imports.add("str");
        const count=tokens.slice(pos,pos+4).join(" ")===". len ( )";
        if (count) pos+=4;
        value="str("+value+")"+(count ? ".as_bytes_len()" : ".as_bytes()");
        continue;
      }
      if (member === "as_bytes" && (value.endsWith(".as_str()") || paramsByName.get(value) === "&")) {
        imports.add("str");
        value = `str(${value})`;
      }
      value += "." + (member === "starts_with" ? "startsWith" : member) + (take("(") ? callArgs() : "");
    }
    return value;
  }

  function condition(bindings?: string[],expected?:string): string {
    let result: string;
    if (take("let")) {
      expect("Some");
      expect("(");
      const binding = ident();
      expect(")");
      expect("=");
      const source = ident();
      if (take(".")) {
        if (!bindings || !iterators.has(source) || binding === source) {
          throw new SyntaxError("目前只支援條件開頭的字元迭代器綁定");
        }
        expect("next");
        expect("(");
        expect(")");
        bindings.push("const " + binding + " = " + source + ".next();");
      } else if (binding !== source) {
        throw new SyntaxError("目前只支援同名 Option 綁定");
      }
      result = binding + " !== null";
    } else {
      result = atom(expected);
      if (take("==")) result += " === " + atom();
      else if (take("!=")) result += " !== " + atom();
    }
    if (take("&&")) return result + " && " + condition();
    if (take("||")) return result + " || " + condition();
    return result;
  }

  // A projected string enum has exactly one object variant. Its remaining
  // variants are numeric, so no tag read or constructor call is needed.
  function matchesExpression() {
    sequence("matches","!","(");
    take("&");
    const subject=ident(),owner=paramsByName.get(subject);
    expect(",");
    while (peek()?.startsWith("//")) pos++;
    take("|");
    if (peek()?.startsWith("'")) return matchesChars(subject);
    const shadow=(id:string)=>paramsByName.has(id) || locals.has(id) ||
      frames.some(frame=>frame.some(u=>u.glob || u.local===id));
    if (nested.length || bindings.has("matches") || shadow("matches") ||
        !resolveUse.standardPrelude?.([],["matches"],privateGlobs))
      throw new SyntaxError("無法確認標準 matches 巨集");
    if (!owner || locals.has(subject)) throw new SyntaxError("需要未遮蔽的列舉參數 "+subject);
    const path=owner.split(".");
    const binding=uses.find(u=>!u.glob && !u.vis && u.local===path[0]);
    const fromGlob=path.length===1 && privateGlobs.length>0 && !bindings.has(owner);
    const shape=(binding || fromGlob) && !shadow(path[0]) && !typeParams.has(path[0]) &&
      resolveUse.enumPattern?.(path,uses);
    if (!shape) throw new SyntaxError("無法確認匯入列舉 "+owner);
    const tests:string[]=[];
    do {
      const parts=segments(),id=parts.pop()!;
      if (parts.join(".")!==owner) throw new SyntaxError("模式不屬於 "+owner);
      if (id===shape.constructor) sequence("(","_",")");
      else if (!shape.members.has(id)) throw new SyntaxError("未知的列舉成員 "+id);
      tests.push(owner+"."+id);
    } while (take("|"));
    take(",");
    expect(")");
    directives.groupedVariants ??= new Set();
    imports.add("matches");
    return "matches("+subject+", "+tests.join(", ")+")";
  }

  function matchesChars(subject:string): string {
    const tests: string[] = [];
    while (true) {
      while (peek()?.startsWith("//")) pos++;
      if (tests.length && take(")")) break;
      if (tests.length) expect("|");
      const ch=character(),value=decodeRustString(ch.slice(1,-1));
      if(Array.from(value).length!==1||!value.isWellFormed())throw SyntaxError("matches! 需要單一 Unicode 字元");
      tests.push(ch.includes("_")&&ch.startsWith("'\\u{")?JSON.stringify(value):ch);
    }
    return "[" + tests.join(", ") + "].includes(" + subject + ")";
  }

  function stringMatch(subject:string,indent:string) {
    expect("{");
    const lines=["switch ("+subject+") {"];
    const values=new Set<string>();
    let fallback=false;
    while (peek()!=="}") {
      if (peek()?.startsWith("//")) { lines.push("    "+tokens[pos++]); continue; }
      if (fallback) throw new SyntaxError("match 萬用分支須置於最後");
      let label="default";
      if (take("_")) fallback=true;
      else {
        const literal=peek();
        // Escape syntax differs across Rust and JS. Preserve UTF-8 literals
        // directly and accept only escape sequences common to both.
        if (!literal?.startsWith('"') || /\\[^"\\nrt]/.test(literal))
          throw new SyntaxError("match 需要字串常值");
        let value:string;
        try { value=JSON.parse(literal); } catch { throw new SyntaxError("無效的 match 字串"); }
        if (values.has(value)) throw new SyntaxError("重複的 match 字串 "+literal);
        values.add(value);
        label="case "+tokens[pos++];
      }
      expect("=>");
      lines.push("    "+label+": "+tail(indent+"        "));
      if (!take(",") && peek()!=="}") throw new SyntaxError("match 分支缺少逗號");
    }
    expect("}");
    if (!fallback) throw new SyntaxError("字串 match 缺少萬用分支");
    lines.push("}");
    return lines.join("\n"+indent);
  }

  // A unit enum has no payload tag. Exhaustive matches can omit the
  // wildcard, including when one arm returns another match.
  function unitMatch(subject:string,name:string,members:readonly string[],indent:string,arm?:()=>string) {
    expect("{");
    const lines=["switch ("+subject+") {"];
    const remaining=new Set(members);
    let fallback=false;
    while (!take("}")) {
      if (fallback) throw new SyntaxError("match 萬用分支須置於最後");
      take("|");
      let label="default";
      if (take("_")) fallback=true;
      else for (;;) {
        const parts=segments();
        const local=parts.at(-1)!;
        const binding=parts.length===1 ? variantBinding(local) : undefined;
        const owner=binding?.name ?? parts.slice(0,-1).join(".");
        const member=owner===name ? local : resolveUse.unitPattern?.(name,parts,nested,frames);
        if (!member || !members.includes(member)) throw new SyntaxError("match 變體不屬於 "+name);
        if (!remaining.delete(member)) throw new SyntaxError("重複的 match 變體 "+member);
        const prefix=binding?.alias ?? parts[0];
        const resolved=parts.length>2 || (parts.length===2 && owner!==name) ? qualified(parts,false)?.name : undefined;
        const path=resolved ?? (parts.length>2 ? undefined :
          binding || parts.length===2 ? tsName(prefix)+"."+local : tsName(local));
        if (!path) throw new SyntaxError("無法解析 match 路徑 "+parts.join("::"));
        label="case "+path;
        if (!take("|")) break;
        lines.push("    "+label+":");
      }
      expect("=>");
      const code=arm ? arm() : tail(indent+"        ");
      lines.push("    "+label+": "+code);
      if (!take(",")) { expect("}"); break; }
    }
    if (!fallback && remaining.size) throw new SyntaxError("match 缺少變體 "+[...remaining].join(", "));
    lines.push("}");
    return lines.join("\n"+indent);
  }

  function tupleMatch(subject:string,name:string,pattern:TuplePattern,indent:string) {
    expect("{");
    let view=name[0].toLowerCase()+name.slice(1);
    while (tokens.includes(view) || tsName(view)!==view) view="$"+view;
    const lines=["const "+view+" = {"];
    const remaining=new Set<string>();
    let index=0;
    for (const [branch,{members}] of pattern) {
      lines.push("    "+branch+": "+subject+".v"+index+++",");
      for (const member of members.keys()) remaining.add(branch+"."+member);
    }
    lines.push("};","switch (true) {");
    for (;;) {
      lines.push(...comments("    "));
      if (take("}")) break;
      take("|");
      for (;;) {
        lines.push(...comments("    "));
        sequence(name,"::");
        const branch=ident(),inner=pattern.get(branch);
        if (!inner) throw new SyntaxError("未知的列舉變體 "+name+"::"+branch);
        sequence("(",inner.local,"::");
        const member=ident(),payload=inner.members.get(member);
        if (payload===undefined || !remaining.delete(branch+"."+member))
          throw new SyntaxError("未知或重複的 match 變體 "+member);
        const field=view+"."+branch;
        if (payload===null) lines.push("    case "+field+" === "+inner.local+"."+member+":");
        else {
          sequence("(","_",")");
          lines.push('    case typeof '+field+' === "object" && "v'+payload+'" in '+field+':');
        }
        expect(")");
        if (!take("|")) break;
      }
      expect("=>");
      const block=take("{");
      let code:string;
      if (tokens[pos+1]==="!" && uses.some(u=>u.local===peek() && !u.glob)) {
        const macro=ident();
        sequence("!","(");
        const message=stringLiteral();
        if (/[{}]/.test(message)) throw new SyntaxError("尚未支援格式化的錯誤訊息");
        sequence(")");
        (directives.bugCalls ??= new Set()).add(macro);
        code="return "+macro+"("+message+");";
      } else code=tail(indent+"        ");
      lines.push("        "+code);
      if (block) expect("}");
      if (!take(",") && !block && peek()!=="}") throw new SyntaxError("match 分支缺少逗號");
    }
    if (remaining.size) throw new SyntaxError("match 缺少變體 "+[...remaining].join(", "));
    imports.add("unreachable");
    return [...lines,"    default: return unreachable();","}"].join("\n"+indent);
  }

  // Match two parameters of the same numeric enum. Check coverage over
  // Rust identities, independently of aliases used to spell each member.
  function pairMatch(indent:string) {
    expect("(");
    const left=ident();
    expect(",");
    const right=ident();
    sequence(")","{");
    const name=paramsByName.get(left),members=name && unitVariants(name);
    if (!name || !members || !members.length || name!==paramsByName.get(right) || left===right ||
        locals.has(left) || locals.has(right) || tsName(left)!==left || tsName(right)!==right)
      throw new SyntaxError("需要兩個同型別的無資料列舉參數");
    const remaining=new Set(members.flatMap(a=>members.map(b=>a+","+b)));
    const choices:{test:string;result:string}[]=[];
    let fallback:string|undefined;
    function variant() {
      const parts=segments();
      const id=resolveUse.unitPattern?.(name!,parts,nested,frames);
      const ref=id && parts.length>1 && !paramsByName.has(parts[0]) && !locals.has(parts[0]) && qualified(parts,false);
      if (!ref || !id) throw new SyntaxError("無法確認配對變體 "+parts.join("::"));
      return {id,value:ref.name};
    }
    function slot(subject:string):{id?:string;value?:string;binding?:string;subject?:string} {
      if (take("_")) return {};
      if (tokens[pos+1]==="::") return variant();
      const binding=ident();
      if (bindings.has(binding) || paramsByName.has(binding) || locals.has(binding) ||
          resolveUse.unitPattern?.(name!,[binding],nested,frames))
        throw new SyntaxError("配對綁定衝突 "+binding);
      return {binding,subject};
    }
    while (!take("}")) {
      const patterns=[];
      do {
        expect("(");
        const a=slot(left);
        expect(",");
        const b=slot(right);
        expect(")");
        const tests=[];
        if (a.id) tests.push(left+" == "+a.value);
        if (b.id) tests.push(right+" == "+b.value);
        if (!tests.length || (a.binding && b.binding)) throw new SyntaxError("配對需要列舉變體");
        let matched=false;
        for (const x of a.id ? [a.id] : members)
          for (const y of b.id ? [b.id] : members)
            if (remaining.delete(x+","+y)) matched=true;
        if (!matched) throw new SyntaxError("配對分支已被覆蓋");
        patterns.push({test:tests.join(" && "),bound:a.binding ? a : b});
      } while (take("|"));
      expect("=>");
      const binding=patterns[0].bound.binding;
      if (patterns.some(p=>p.bound.binding!==binding)) throw new SyntaxError("配對分支綁定不一致");
      fallback=undefined;
      if (binding) {
        expect(binding);
        if (patterns.length>1) fallback=patterns[0].bound.subject;
        for (const p of patterns) choices.push({test:p.test,result:p.bound.subject!});
      } else {
        choices.push({test:patterns.map(p=>p.test).join(" || "),result:variant().value});
      }
      if (!take(",") && peek()!=="}") throw new SyntaxError("配對分支缺少逗號");
    }
    if (remaining.size) throw new SyntaxError("配對 match 缺少變體 "+[...remaining][0]);
    // The final arm is exhaustive. For alternatives binding different
    // tuple positions use the first binding as the default selection.
    fallback ??= choices.pop()!.result;
    return "return "+[...choices.map(c=>"("+c.test+") ? "+c.result+" :"),fallback+";"].join("\n"+indent+"    ");
  }

  // Only disjoint, qualified variants and a final wildcard. Read the tag once.
  function matchTail(indent: string): string {
    if (peek()==="(") return pairMatch(indent);
    const subject = ident();
    const name = paramsByName.get(subject);
    if (!name) throw new SyntaxError("match 需要列舉參數");
    if (name==="&") return stringMatch(subject,indent);
    const pattern=resolveUse.tuplePattern?.(name,nested,uses);
    if (pattern) return tupleMatch(subject,name,pattern,indent);
    if (!layouts.has(name)) {
      const members=unitVariants(name);
      if (!members?.length) throw new SyntaxError("match 需要可解析的列舉參數 "+name);
      return unitMatch(subject,name,members,indent);
    }
    expect("{");
    if (layouts.get(name)==="tuple") throw new SyntaxError("尚未支援單欄位列舉解構 "+name);
    const units: string[] = [], payloads: string[] = [];
    while (!take("_")) {
      const pattern=path().split(".");
      const variant=pattern.pop()!;
      if (pattern.join(".")!==name) throw new SyntaxError("match 變體不屬於 "+name);
      const object = take("{");
      const fields: string[] = [];
      if (object) {
        while (!take("}")) {
          if (take("..")) { expect("}"); break; }
          const field = ident();
          if (field === subject) throw new SyntaxError("match 欄位遮蔽參數");
          fields.push(field);
          if (!take(",")) { expect("}"); break; }
        }
      }
      expect("=>");
      const code = tail(indent + "        ");
      const lines = object ? payloads : units;
      lines.push(object ? `case ${name}.${variant}: {` : `if (${subject} === ${name}.${variant}) {`);
      if (fields.length) lines.push(`    const { ${fields.join(", ")} } = ${subject};`);
      lines.push("    " + code, "}");
      expect(",");
    }
    expect("=>");
    const fallback = tail(indent);
    take(",");
    expect("}");
    const out: string[] = [];
    if (payloads.length) {
      if (layouts.get(name) === "mixed") {
        out.push(`if (typeof ${subject} === "number") {`);
        out.push(...units.map(line => "    " + line), "    " + fallback, "}");
      }
      out.push(`switch (${subject}.tag) {`, ...payloads.map(line => "    " + line), "}");
    } else out.push(...units);
    return [...out, fallback].join("\n" + indent);
  }

  function tail(indent: string,expected?:string): string {
    if (peek() === "std" && tokens[pos + 1] === "::" && tokens[pos+2]==="iter") {
      for (const token of ["std", "::", "iter", "::", "from_fn", "(", "move", "||"]) expect(token);
      imports.add("std");
      const body = block(indent);
      expect(")");
      return "return std.iter.from_fn(() => " + body + ");";
    }
    if (take("match")) return matchTail(indent);
    if (peek()==="unreachable" && tokens[pos+1]==="!") {
      sequence("unreachable","!","(",")");
      if (bindings.has("unreachable") || paramsByName.has("unreachable")) throw new SyntaxError("unreachable 名稱衝突");
      imports.add("unreachable");
      return "unreachable();";
    }
    if (!take("if")) return "return " + condition(undefined,expected) + ";";
    const conditions: string[] = [];
    const test = condition(conditions);
    const yes = block(indent,expected);
    expect("else");
    const no = peek() === "if" ? tail(indent,expected) : block(indent,expected);
    if (no.startsWith("const ")) throw new SyntaxError("不支援 else if 中的迭代器綁定");
    return [...conditions, `if (${test}) ${yes} else ${no}`].join("\n" + indent);
  }

  // Rust use items are in scope from the start of the enclosing block.
  // Collect this level before rendering statements. Nested blocks do their
  // own pass, with the surrounding imports available for alias resolution.
  const ends = new Map<number,number>();
  // Compact enum globs only when the complete frame is known.
  // Module globs and mixed frames still need normal Rust import resolution.
  function enumGlobs(local:Directives,indent:string) {
    const names=new Set<string>();
    const occupied=new Set(tokens);
    const owners=new Map<string,VariantBinding|null>();
    const lines:string[]=[];
    for (const u of local.uses) {
      if (!u.glob || u.vis) return;
      const path=u.path[0]==="self" ? u.path.slice(1) : u.path;
      if (!path.length || path.length>2 || !path[0] || (path.length===2 && tsName(path[0])!==path[0])) return;
      const root=path[0],name=path.join(".");
      if (local.outer?.some(level=>level.some(v=>v.glob || v.local===root))) return;
      const members=u.path.length===1 ? unitVariants(name) :
        path.length===2 && !paramsByName.has(root) && !locals.has(root) &&
        resolveUse.unitVariants?.(name,nested,u);
      if (!members || !members.length) return;
      if (names.has(name)) continue;
      globReferences.add(root);
      names.add(name);
      let alias=path.at(-1)![0];
      while (occupied.has(alias)) alias="$"+alias;
      occupied.add(alias);
      lines.push(indent+"const "+alias+" = "+tsName(name)+";");
      for (const member of members) {
        if (paramsByName.has(member)) throw new SyntaxError("列舉變體與參數同名 "+member);
        owners.set(member,owners.has(member) ? null : {name,alias});
      }
    }
    blockVariants.set(local.uses,owners);
    return lines;
  }
  function enterBlock(indent: string): string[] {
    const local: Directives = {uses:[],modules:[],outer:[...frames]};
    const blockBindings=new Set<string>();
    for (let i=pos; i<tokens.length && tokens[i]!=="}";) {
      // JS let/const shadow the whole block, even before the initializer.
      if (tokens[i]==="let") blockBindings.add(tokens[i+(tokens[i+1]==="mut" ? 2 : 1)]);
      if (tokens[i]==="use" && tokens[i+1]!=="<") {
        const end=readDirective(tokens,i,local);
        ends.set(i,end);
        i=end;
      } else if (["(","{","["].includes(tokens[i])) i=groupEnd(tokens,i);
      else i++;
    }
    frames.unshift(local.uses);
    if (!local.uses.length) return [];
    const aliases=enumGlobs(local,indent);
    if (aliases) return aliases;
    // A local name used nowhere outside this block cannot shadow another
    // reference when emitted as a named ES import.
    if (!nested.length && !privateGlobs.length && tokens[pos-1]==="{") {
      const end=groupEnd(tokens,pos-1);
      if (frames.length===1) local.enclosingImports=uses.filter(u=>!u.vis && !u.glob && !paramsByName.has(u.local) && !locals.has(u.local));
      if (local.enclosingImports && !local.uses.some(u=>u.glob)) {
        for (const u of local.uses) blockBindings.add(u.local);
        const roots=new Set(local.uses.map(u=>u.path[0]));
        local.enclosingModules=new Map(local.enclosingImports.filter(u=>roots.has(u.local) &&
          !blockBindings.has(u.local)).map(u=>[u.local,u]));
      }
      local.isolatedNames=new Set(local.uses.filter(u=>!u.glob && !bindings.has(u.local) && tsName(u.local)===u.local &&
        !tokens.some((t,i)=>t===u.local && (i<pos || i>=end))).map(u=>u.local));
    }
    const lines: string[] = [];
    hoisted.push(...resolveUse(local,[],nested,lines,hoisted));
    return lines.map(line => indent + line);
  }
  function skipUse() {
    const end=ends.get(pos);
    if (!end) throw new SyntaxError("無法定位區塊匯入");
    pos=end;
  }

  // Recognize a byte search followed by fixed-size slice patterns. The
  // wildcard first byte is already constrained by the search result.
  function byteLoop(bytes:string,indent:string) {
    sequence("loop","{","match");
    const search=path();
    if (search!=="memchr.memchr" || bindings.has("memchr")) throw new SyntaxError("需要 memchr 位元組搜尋");
    function byte() {
      const literal=integerText(tokens[pos++],"u8");
      if (!literal) throw new SyntaxError("需要 u8 常數");
      return literal;
    }
    expect("(");
    const needle=byte();
    const lead=Number(needle.replaceAll("_",""));
    if (lead<0xE0 || lead>0xEF) throw new SyntaxError("需要三位元組 UTF-8 起始位元組");
    sequence(",",bytes,")","{","Some","(");
    const index=ident();
    sequence(")","=>","{");
    const docs=comments(indent+"        ");
    expect("let");
    const part=ident();
    const helpers=["memchr","match3","match","loop","slice"];
    if (new Set([bytes,index,part]).size!==3 || helpers.some(n=>bindings.has(n) || paramsByName.has(n) ||
        [bytes,index,part].includes(n))) throw new SyntaxError("位元組迴圈名稱衝突");
    sequence("=","&",bytes,"[",index,"..",index,"+","3","]",";","match",part,"{");
    const conditions:string[]=[];
    do {
      sequence("[","_",",");
      const second=byte();
      expect(",");
      const min=byte();
      sequence("..","=");
      const max=byte();
      if (Number(min.replaceAll("_",""))>Number(max.replaceAll("_",""))) throw new SyntaxError("無效位元組範圍");
      expect("]");
      conditions.push("match3("+[part,second,min,max].join(", ")+")");
    } while (take("|"));
    sequence("=>","break","true",",","_","=>","{","}");
    take(",");
    sequence("}",bytes,"=","&",bytes,"[",index,"+","3","..","]",";","}");
    take(",");
    sequence("None","=>","{","break","false",";","}");
    take(",");
    sequence("}","}");
    for (const helper of helpers) imports.add(helper);
    return [indent+"return loop(() => match("+search+"("+needle+", "+bytes+"), {",
      indent+"    Some("+index+") {",...docs,
      indent+"        let "+part+" = slice("+bytes+", "+index+", "+index+" + 3);",
      indent+"        if ("+conditions.join(" || ")+") return true;",
      indent+"        "+bytes+" = slice("+bytes+", "+index+" + 3);",
      indent+"        return null;",indent+"    },",indent+"    None() { return false; }",indent+"}));"];
  }

  function block(indent: string,expected?:string): string {
    expect("{");
    const inner = indent + "    ";
    const lines = ["{",...enterBlock(inner)];
    while (true) {
      while (peek()?.startsWith("//")) lines.push(inner + tokens[pos++]);
      if (peek() === "use") {
        skipUse();
        continue;
      }
      if (peek()==="assert" && tokens[pos+1]==="!") {
        if (bindings.has("assert") || paramsByName.has("assert") || locals.has("assert") ||
            frames.some(frame=>frame.some(u=>u.glob || u.local==="assert")) ||
            !resolveUse.standardPrelude?.(nested,["assert"],privateGlobs))
          throw new SyntaxError("無法確認 assert 來源");
        sequence("assert","!","(");
        const negate=take("!"),receiver=ident(),owner=paramsByName.get(receiver);
        sequence(".","contains");
        const condition=owner && flagContains(receiver,owner,id=>locals.has(receiver) || locals.has(id) || paramsByName.has(id));
        if (!condition) throw new SyntaxError("無法確認斷言旗標 "+receiver);
        expect(",");
        const message=assertMessage();
        imports.add("assert");
        lines.push(inner+"assert("+(negate ? "!" : "")+condition+", "+message+");");
        continue;
      }
      if (peek() !== "let") break;
      expect("let");
      const mutable = take("mut");
      const local = ident();
      expect("=");
      let value = atom();
      expect(";");
      locals.add(local);
      if (value.endsWith(".chars()")) {
        imports.add("str");
        iterators.add(local);
        value = "str(" + value.slice(0, -8) + ").chars()";
      }
      lines.push(inner + (mutable ? "let " : "const ") + local + " = " + value + ";");
      if (mutable && value.startsWith("str(") && value.endsWith(").as_bytes()") && peek()==="loop") {
        lines.push(...byteLoop(local,inner),indent+"}");
        expect("}");
        frames.shift();
        return lines.join("\n");
      }
    }
    lines.push(inner + tail(inner,expected), indent + "}");
    expect("}");
    frames.shift();
    return lines.join("\n");
  }

  // Preserve static borrows in type-only records. A one-element tuple
  // describes Rust's [T] syntax to the compatibility type, not a JS tuple.
  const staticFields=new Map<string,string>();
  function recordStaticField(field:string,start:number,ty:string) {
    const parts=tokens.slice(start,pos);
    const optional=parts[0]==="Option" && parts[1]==="<" && parts.at(-1)===">";
    const borrow=optional ? parts.slice(2,-1) : parts;
    if (borrow.slice(0,3).join(" ")!=="& ' static") return;
    const inner=borrow.slice(3).join(" ");
    let value:string;
    if (inner==="str") value="$static<str>";
    else if (inner==="[ & ' static str ]") value="$static<[$static<str>]>";
    else if (/^\[ \w+ \]$/.test(inner) && ty.includes("readonly "+borrow[4]+"[]"))
      value="$static<["+borrow[4]+"]>";
    else return;
    staticFields.set(field,optional ? "Option<"+value+">" : value);
  }

  function constructorField():string {
    if (itemSignature) return type("recordField");
    if (peek()==="bool" && !bindings.has("bool") && (!privateGlobs.length || direct)) {
      pos++;
      return "boolean";
    }
    if (peek()==="&" && !bindings.has("str") && (!privateGlobs.length || direct)) {
      const i=pos+(tokens[pos+1]==="'" && tokens[pos+2]==="static" ? 3 : 1);
      if (tokens[i]==="str") { pos=i+1; return "string"; }
    }
    return type();
  }

  const payloadMembers=new Map<string,Map<string,Payload>>();
  const payloadInstances=new Map<string,PayloadInstance>();
  const recordFields=new Map<string,Map<string,string>>();
  const recordVariables=new Map<string,string[]>();
  const positionalRecords=new Map<string,{fields:Map<string,string>;params:string[]}>();
  const recordInstances=new Map<string,RecordInstance>();
  // Helper attributes belong to the derive on this item. Preserve their
  // spelling without treating their arguments as runtime expressions.
  function helperComment(start:number) {
    return attributeComment(tokens.slice(start,pos));
  }
  function metadata(start:number,member=false){
    const end=groupEnd(tokens,start+1);
    if(!metadataAttribute(tokens.slice(start+2,end-1),member?"member":"item"))return;
    for(let i=start;i<end;i++)erasedPositions.add(i);
    pos=end;
    return helperComment(start);
  }

  function helperOptions(member:boolean){
    const {end,constants}=helperArguments(tokens,pos,member);
    pos=end;
    for(const index of constants){
      const name=identifierName(tokens[index]).normalize("NFC");
      erasedPositions.add(index);
      if (!uses.some(u=>!u.glob && u.local===name)) {
        if (!privateGlobs.length || bindings.has(name)) throw new SyntaxError("缺少屬性常數匯入 "+name);
        globReferences.add(name);
      }
      (directives.helperConstants??=new Set()).add(name);
    }
  }

  function memberHelper(itemDerives:readonly string[]) {
    const start=pos;
    const attr=metadata(start,true);
    if(attr)return attr;
    sequence("#","[");
    const helper=ident();
    const owner=itemDerives.find(name=>resolveUse.isDerive?.(name,nested,helper));
    if (!owner) throw new SyntaxError("未由目前 derive 宣告的欄位屬性 "+helper);
    helperOptions(true);
    expect("]");
    return helperComment(start);
  }

  function itemVisibility(){
    const {scope,end}=readVisibility(tokens,pos);
    if(scope && scope!=="pub" && scope!=="self"){
      if(resolveUse.visibilityLimit)resolveUse.visibilityLimit(scope,nested);
      else if(scope!=="crate"&&scope!=="in crate"&&scope!=="in self")
        throw new SyntaxError("限制可見性需要來源模組索引");
    }
    pos=end;
    return scope;
  }

  function namedFields(isStruct: boolean,itemDerives:readonly string[]=[],constructor=false,record?:Map<string,string>): string[] {
    const indent = isStruct ? "    " : "        ";
    const fields: string[] = [];
    while (!take("}")) {
      if (peek()?.startsWith("//")) {
        fields.push(indent + tokens[pos++]);
        continue;
      }
      if (peek()==="#") {
        fields.push(indent+memberHelper(itemDerives));
        if (peek()==="}") throw new SyntaxError("欄位屬性後缺少欄位");
        continue;
      }
      if (isStruct) itemVisibility();
      const field = identifierToken(peek()) ? identifierName(tokens[pos++]).normalize("NFC") : ident();
      if (!isStruct && !constructor && field === "tag") throw new SyntaxError("欄位 tag 與變體標籤衝突");
      expect(":");
      const start=pos;
      const ty = constructor ? constructorField() : type(isStruct || itemDerives.length ? "recordField" : undefined);
      if (isStruct) recordStaticField(field,start,ty);
      if (record?.has(field)) throw new SyntaxError("重複結構欄位 "+field);
      record?.set(field,ty);
      const comma = take(",");
      fields.push(`${indent}${field}: ${ty}${comma ? "," : ""}`);
      if (!comma) {
        expect("}");
        break;
      }
    }
    if (!fields.length&&!isStruct) throw new SyntaxError("不支援空結構");
    if(isStruct&&record?.size===0)fields.push("    readonly [key: string]: never;");
    return fields;
  }

  const cloneTypes=new Set<string>(),copyEnums=new Set<string>(),debugTypes=new Set<string>();
  const vectors=new Map<string,{name:string;fields:Map<string,string>;emit:(clone:string)=>void;display:()=>void}>();
  let vectorSize=false;
  function vectorWrapper():string {
    const name=ident();
    const standard=(names:string[])=>names.every(n=>!bindings.has(n)) &&
      !!resolveUse.standardPrelude?.(nested,names,privateGlobs);
    if (!standard(["Vec","isize","usize"]) || tsName(name)!==name)
      throw new SyntaxError("需要標準 Vec 欄位 "+name);
    directives.vectorWrapper=true;
    sequence("(","pub");
    const field=type(),element=/^Vec<(\w+)>$/.exec(field)?.[1];
    if (!element || !localTypes.has(element)) throw new SyntaxError("需要本地向量元素結構");
    take(",");
    sequence(")",";");
    const units=new Map([...variants].filter(([id])=>!layouts.has(id)));
    const start=pos;
    const methods=vectorMethods(tokens,start,name,element,units,bindings,standard);
    if (methods.usesSize) vectorSize=true;
    pos=methods.end;
    const head="export class "+name+" {\n    constructor(public v: "+field+") {}";
    const index=items.length;
    if (methods.elementFields && !methods.methods.has("map") && !methods.methods.has("clone")) {
      vectors.set(element,{name,fields:methods.elementFields,emit(clone) {
        const base="export class "+name+" extends Vec.Box<"+element+"> {";
        items[index]=items[index].replace(head,base+"\n"+clone);
      },display() {
        const {lines}=vectorMethods(tokens,start,name,element,units,bindings,standard,true);
        const base="export class "+name+" extends fmt."+name+" {";
        items[index]=items[index].split(head)[0]+[base,...lines,"}"].join("\n");
      }});
    }
    return [head,...methods.lines,"}"].join("\n");
  }

  // A tuple struct has its own constructor and type identity. Its fields
  // are numbered in Rust, unlike an unwrapped tuple or a named record.
  function positionalFields(name:string,record:Map<string,string>,derives:readonly string[]){
    if(tsName(name)!==name)throw SyntaxError("tuple struct 名稱衝突 "+name);
    const lines:string[]=[];
    while(!take(")")){
      if(peek()?.startsWith("//")){lines.push("        "+tokens[pos++]);continue;}
      while(peek()==="#")lines.push("        "+memberHelper(derives));
      if(publicTupleField(tokens,pos))pos++;
      else itemVisibility();
      const key=String(record.size),t=type("recordField");
      record.set(key,t);
      lines.push("        public v"+key+": "+t+",");
      if(!take(",")){expect(")");break;}
    }
    expect(";");
    const params=recordVariables.get(name)??[];
    positionalRecords.set(name,{fields:record,params});
    if(!params.length)recordInstances.set(name,{name,fields:record,positional:true});
    const ctor=lines.length===record.size&&lines.join("").length<90?
      "("+lines.map(l=>l.trim().slice(0,-1)).join(", ")+")":
      "(\n"+lines.join("\n")+"\n    )";
    return "    constructor"+ctor+" {}";
  }

  function structItem(itemDerives:readonly string[]): string {
    const name = ident();
    const scope=peek()==="<"||peek()==="("?itemGenerics(true):undefined;
    const params=scope?.render()??"";
    if(params)recordVariables.set(name,[...[...regionsInScope].map(id=>"$"+id),...typeParams]);
    const positional=take("(");
    if(!positional)expect("{");
    const record=new Map<string,string>();
    recordFields.set(name,record);
    const fields=positional?[positionalFields(name,record,itemDerives)]:namedFields(true,itemDerives,false,record);
    if (scope) {
      for(const id of typeParams)if(!signatureTypes.has(id))throw SyntaxError("欄位型別未保留型別參數 "+id);
      // One borrowed field already carries a region in the exported type.
      for (const id of regionsInScope) if (!signatureRegions?.has("$"+id))
        throw new SyntaxError("欄位型別未保留生命週期 "+id);
      scope.close();
    }
    if(positional)return ["export class "+name+params+" {",...fields,"}"].join("\n");
    const namespace=!nested.length && !params && resolveUse.recordNamespace?.(name,record);
    return [`export interface ${name}${params} {`, ...fields, "}",...(namespace ? [namespace] : [])].join("\n");
  }

  const objectTraits=new Map<string,Map<string,TraitMethod>>();
  const appliedAliases:(()=>void)[]=[];
  function aliasItem(docs:string[]):string {
    const start=pos-2;
    const name=ident();
    const parameters:string[]=[];
    const defaults=new Set<string>();
    let required=0;
    regionsInScope.clear();
    if (take("<")) {
      do {
        if (take("'")) {
          const id=ident();
          if (typeParams.size || regionsInScope.has(id) || id==="static" || id==="_")
            throw new SyntaxError("無效的生命週期 "+id);
          regionsInScope.add(id);
          parameters.push("$"+id);
          continue;
        }
        const param=ident();
        if (param==="const" || typeParams.has(param)) throw new SyntaxError("不支援的型別參數 "+param);
        if (defaults.has(param)) throw new SyntaxError("預設型別被參數遮蔽 "+param);
        if (take("=")) {
          if (![",",">"].includes(tokens[pos+1]) || !uses.some(u=>!u.glob && u.local===peek()) ||
              typeParams.has(peek()) || param===peek())
            throw new SyntaxError("無法確認預設型別 "+peek());
          defaults.add(peek());
          parameters.push(param+" = "+type());
        } else {
          if (defaults.size) throw new SyntaxError("預設型別參數必須在最後");
          parameters.push(param);
          required++;
        }
        typeParams.add(param);
      } while (take(",") && peek()!==">");
      expect(">");
    }
    expect("=");
    if (!nested.length && !typeParams.size && !regionsInScope.size && take("dyn")) {
      const base=ident();
      if (!objectTraits.has(base)) throw new SyntaxError("無法確認動態 trait "+base);
      const bounds=take("+") ? standardBounds(name,undefined,false,true) : [];
      if (new Set(bounds).size!==bounds.length) throw new SyntaxError("重複的動態 trait 約束 "+name);
      expect(";");
      return "export type "+name+" = "+[base,...bounds].join(" & ")+";";
    }
    aliasBody=true;
    if (regionsInScope.size) {
      inSignature=true;
      signatureRegions=new Set();
    }
    const value=type();
    aliasBody=false;
    expect(";");
    for (const id of regionsInScope) if (!signatureRegions?.has("$"+id))
      throw new SyntaxError("別名型別未保留生命週期 "+id);
    const params=parameters.length ? "<"+parameters.join(", ")+">" : "";
    const head="export type "+name+params+" = ";
    if (regionsInScope.size) aliasArities.set(name,{
      regions:regionsInScope.size,minimum:required,maximum:typeParams.size,
    });
    if (!nested.length && regionsInScope.size===1 && !typeParams.size && resolveUse.appliedAlias) {
      // A specialized enum needs its own generated module. Request it only
      // once the entire consumer has parsed and its imports have resolved.
      const index=items.length,source=tokens.slice(start,pos).join(" "),resolveAlias=resolveUse.appliedAlias;
      appliedAliases.push(()=>{
        const spec=resolveAlias(name,source,uses);
        if (spec) items[index]=[...docs,head+"import("+JSON.stringify(spec)+")."+name+params+";"].join("\n");
      });
    }
    regionsInScope.clear();
    signatureRegions=undefined;
    inSignature=false;
    typeParams.clear();
    return head+value+";";
  }

  function assertMessage() {
    const message=stringLiteral();
    if (/[{}]/.test(message)) throw new SyntaxError("未支援的格式化斷言訊息");
    take(",");
    sequence(")",";");
    return message;
  }

  function stringLiteral():string {
    const token=tokens[pos++];
    const raw=/^r(#{0,255})"([\s\S]*)"\1$/.exec(token);
    if (raw) return JSON.stringify(raw[2]);
    // Only emit escapes with the same meaning in Rust and TypeScript.
    if (!/^"(?:[^"\\\n\r]|\\(?:["'\\nrt]|0(?!\d)|x[0-7][\da-fA-F]|u\{[\da-fA-F]{1,6}\}))*"$/.test(token))
      throw new SyntaxError("預期可轉換的字串常值");
    return token;
  }

  // Borrowed statics are shared by all importers. Freeze each record and
  // slice, including nested values, after checking their declared types.
  function staticValue(ty:string,indent:string):string {
    const inner=indent+"    ";
    const slice=/^readonly (\w+)\[\]$/.exec(ty);
    if (slice) {
      sequence("&","[");
      const entries:string[]=[];
      while (!take("]")) {
        entries.push(...comments(inner));
        if (take("]")) break;
        entries.push(inner+staticValue(slice[1],inner)+",");
        if (!take(",")) { expect("]"); break; }
      }
      return ["Object.freeze([",...entries,indent+"] as const)"].join("\n");
    }
    const fields=recordFields.get(ty);
    if (fields) {
      sequence(ty,"{");
      const remaining=new Map(fields),lines=["Object.freeze<"+ty+">({"];
      while (!take("}")) {
        lines.push(...comments(inner));
        if (take("}")) break;
        const field=ident(),expected=remaining.get(field);
        if (!expected || field==="__proto__") throw new SyntaxError("無效的靜態欄位 "+ty+"."+field);
        remaining.delete(field);
        expect(":");
        lines.push(inner+field+": "+staticValue(expected,inner)+",");
        if (!take(",")) { expect("}"); break; }
      }
      if (remaining.size) throw new SyntaxError("缺少靜態欄位 "+[...remaining.keys()].join(", "));
      return [...lines,indent+"})"].join("\n");
    }
    const optional=/^Option<(\w+)>$/.exec(ty);
    if (optional && !bindings.has("Option") && !bindings.has(peek()) &&
        resolveUse.standardPrelude?.(nested,["Option","Some","None"],privateGlobs)) {
      if (take("None")) return "null";
      sequence("Some","(");
      const value=staticValue(optional[1],indent);
      take(",");
      expect(")");
      imports.add("Some");
      return "Some("+value+")";
    }
    if (ty==="str" && !bindings.has("str")) return stringLiteral();
    if (ty==="bool" && ["true","false"].includes(peek())) return tokens[pos++];
    if (variants.has(ty) && !layouts.has(ty)) {
      sequence(ty,"::");
      const id=ident();
      if (!variants.get(ty)!.includes(id)) throw new SyntaxError("無效的靜態列舉變體 "+ty+"::"+id);
      return ty+"."+id;
    }
    const value=symbolConstant(ty);
    if (value) return value;
    throw new SyntaxError("尚未支援的靜態欄位型別 "+ty);
  }

  function stringItem() {
    const end=stringItemEnd(tokens,pos-1);
    if (!end) return;
    const name=ident();
    const binding=uses.find(u=>!u.glob && u.local==="str");
    if (localTypes.has("str") || tsName(name)!==name ||
        !(resolveUse.primitiveStr?.(nested,binding) ?? !bindings.has("str")))
      throw new BindingConflict("無法確認字串宣告 "+name);
    pos=end-2;
    const text=stringLiteral();
    expect(";");
    return "export const "+name+": string = "+text+";";
  }
  function staticItem() {
    const textItem=stringItem();
    if (textItem) return textItem;
    const name=ident();
    expect(":");
    if (peek()==="[") return fixedItem(name);
    const ty=type();
    if (bindings.has("Object") || !/^readonly \w+\[\]$/.test(ty)) throw new SyntaxError("需要不可變的靜態切片 "+name);
    expect("=");
    const value=staticValue(ty,"");
    expect(";");
    return "export const "+name+": "+ty+" = "+value+";";
  }

  // arrayType checks the type and records its imports. Check the literal
  // against each dimension before emitting a deeply immutable value.
  function fixedItem(name:string) {
    const shape={lengths:[] as number[],scalar:""};
    const ty=arrayType(false,shape),{lengths,scalar}=shape;
    lengths.reverse();
    if(bindings.has(scalar)||importedTypeName(scalar)||bindings.has("Object")||
       !/^(?:u(?:8|16|32|64|size)|i(?:8|16|32)|bool|char)$/.test(scalar))
      throw SyntaxError("不支援的陣列元素型別 "+scalar);
    function element(){
      if(scalar==="char"){
        const value=decodeRustString(character().slice(1,-1));
        if([...value].length!==1)throw SyntaxError("預期單一 Unicode 純量值");
        return JSON.stringify(value);
      }
      if(scalar==="bool"){
        if(peek()!=="true"&&peek()!=="false")throw SyntaxError("預期布林值");
        return tokens[pos++];
      }
      const negative=scalar.startsWith("i")&&take("-");
      const value=typedIntegerText(tokens[pos++],scalar,negative);
      if(value===undefined)throw SyntaxError("陣列常數超出型別範圍 "+scalar);
      return value;
    }
    function array(level:number,indent:string):string{
      expect("[");
      const inner=indent+"    ",leaf=level+1===lengths.length,lines:string[]=[];
      let count=0,multiline=!leaf;
      while(true){
        const before=comments(inner);
        lines.push(...before);
        multiline ||= before.length>0;
        if(take("]"))break;
        const value=leaf?element():array(level+1,inner);
        const after=comments(inner);
        multiline ||= after.length>0;
        count++;
        const comma=take(",");
        lines.push(inner+value+(comma?",":""),...after);
        if(!comma){expect("]");break;}
      }
      if(count!==lengths[level])throw SyntaxError("陣列長度不符 "+name+"，預期 "+lengths[level]+"，讀到 "+count);
      const body=multiline?"\n"+lines.join("\n")+"\n"+indent:lines.map(l=>l.trimStart()).join(" ");
      return "Object.freeze(["+body+"] as const)";
    }
    expect("=");
    const value=array(0,"");
    expect(";");
    return "export const "+name+": "+ty+" = "+value+";";
  }

  function constItem():string {
    const textItem=stringItem();
    if (textItem) return textItem;
    const name=ident();
    expect(":");
    if (peek()==="[") return fixedItem(name);
    const hadStr=imports.has("str");
    const start=pos;
    const scalar=type();
    expect("=");
    const constant=symbolConstant(scalar) ?? (peek()===scalar && recordConstant(false));
    if (constant) {
      expect(";");
      return "export const "+name+": "+scalar+" = "+constant+";";
    }
    if (scalar==="str" && tokens[start]==="&" && !bindings.has("str")) {
      const text=stringLiteral();
      expect(";");
      return "export const "+name+": str = "+text+";";
    }
    const associated=peek()===scalar && tokens[pos+1]==="::" && indexMembers(scalar);
    if (associated && (["MAX","ZERO"].includes(tokens[pos+2]) || associated.has(tokens[pos+2]))) {
      const member=tokens[pos+2];
      sequence(scalar,"::",member,";");
      return `export const ${name}: ${scalar} = ${scalar}.${member};`;
    }
    const element=constSliceElement(tokens,start);
    if (element && scalar==="readonly "+element+"[]" && !bindings.has(element)) {
      const strings=element==="str";
      if (strings && !hadStr) imports.delete("str");
      sequence("&","[");
      const entries:string[]=[];
      while (!take("]")) {
        entries.push(strings ? stringLiteral() : character());
        if (!take(",")) { expect("]"); break; }
      }
      expect(";");
      if (strings) return "export const "+name+": readonly string[] = ["+entries.join(", ")+"];";
      return "export const "+name+": "+scalar+" = [\n    "+entries.join(", ")+(entries.length ? "," : "")+"\n];";
    }
    const literal=integerText(peek(),scalar);
    if (literal===undefined || bindings.has(scalar)) {
      throw new SyntaxError("不支援的常數或超出型別範圍 "+name);
    }
    pos++;
    expect(";");
    return `export const ${name}: ${scalar} = ${literal};`;
  }

  // The property name discriminates the payload without an indexed
  // access. Variant<typeof E> recovers the union of constructor results.
  function tupleEnum(name:string,itemDerives:readonly string[]):string {
    directives.tupleConstructors=true;
    const scope=peek()==="<"||multi.has(name)?itemGenerics(true):undefined;
    const params=scope?.render()??"";
    const lines=["export const "+name+" = {"],types:string[]=[];
    const members=new Map<string,Payload>();
    if (params) {
      recordVariables.set(name,[...[...regionsInScope].map(id=>"$"+id),...typeParams]);
      payloadMembers.set(name,members);
    }
    function helpers() {
      while (peek()==="#") lines.push("    "+memberHelper(itemDerives),...comments("    "));
    }
    expect("{");
    while (true) {
      lines.push(...comments("    "));
      if (take("}")) break;
      helpers();
      const member=ident(),index=members.size;
      if (member==="__proto__" || members.has(member)) throw new SyntaxError("無效的列舉成員 "+member);
      const fields=new Map<string,string>();
      const prefix="    "+member+": ";
      const result=") => ({ v"+index+": v }),";
      const branch:Payload={kind:"unit",fields};
      members.set(member,branch);
      if (take("(")) {
        branch.kind="tuple";
        while (true) {
          lines.push(...comments("    "));
          if (take(")")) break;
          helpers();
          fields.set(String(fields.size),constructorField());
          lines.push(...comments("    "));
          if (!take(",")) { expect(")"); break; }
        }
        const args=(fields.size===1?"v: ":"...v: ")+payloadType(branch);
        lines.push(prefix+params+"("+args+result);
      } else if (take("{")) {
        branch.kind="record";
        lines.push(prefix+params+"(v: {",...namedFields(false,itemDerives,true,fields),"    }"+result);
      } else lines.push(prefix+index+",");
      if (params) types.push(branch.kind==="unit"?String(index):"{ v"+index+": "+payloadType(branch)+" }");
      if (!take(",")) { expect("}"); break; }
    }
    lines.push("} as const;");
    if (params) {
      for(const id of typeParams)if(!signatureTypes.has(id))throw SyntaxError("欄位型別未保留型別參數 "+id);
      for(const id of regionsInScope)if(!signatureRegions?.has("$"+id))throw SyntaxError("欄位型別未保留生命週期 "+id);
      lines.push("export type "+name+params+" = "+types.join(" | ")+";");
    }
    scope?.close();
    return lines.join("\n");
  }

  function enumItem(itemDerives:readonly string[]): string {
    const name = ident();
    if (layouts.get(name)==="tuple") return tupleEnum(name,itemDerives);
    const choice=genericChoice(tokens,pos-1);
    if (choice) {
      if (choices.has(name) || bindings.has("matches")) throw new SyntaxError("泛型列舉名稱衝突 "+name);
      choices.add(name);
      pos=choice.end;
      return choice.code;
    }
    let generics="";
    if (take("<")) {
      expect("'");
      const region=ident();
      if (region==="static" || region==="_") throw new SyntaxError("無效的生命週期 "+region);
      regionsInScope.clear();
      regionsInScope.add(region);
      if (bindings.has(name+"Value")) throw new SyntaxError("列舉資料型別名稱衝突 "+name+"Value");
      generics="<$"+region;
      while(peek()===","&&tokens[pos+1]==="'"){
        pos+=2;
        const id=ident();
        if(regionsInScope.has(id)||id==="static"||id==="_")throw SyntaxError("無效的生命週期 "+id);
        generics+=", $"+id;
        regionsInScope.add(id);
      }
      if (take(",")) {
        associatedOwner=ident();
        if (bindings.has(associatedOwner) || ["Types","Self"].includes(associatedOwner))
          throw new SyntaxError("關聯型別名稱衝突");
        expect(":");
        erasedPositions.add(pos);
        bindAssociated(ident());
        sequence("+","?","Sized");
        generics+=", "+associatedOwner+" extends Types";
      }
      expect(">");
      generics+=">";
      genericRecords.set(name,{regions:regionsInScope.size,args:associated ? 1 : 0});
      inSignature=true;
    }
    const trailingDocs:string[]=[];
    const shapes:EnumFields=new Map();
    const variants: { name: string; docs: string[]; fields: string[]; value?: string }[] = [];
    expect("{");
    while (!take("}")) {
      const docs: string[] = [];
      while (peek()?.startsWith("//")) docs.push("    " + tokens[pos++]);
      if (take("}")) { trailingDocs.push(...docs); break; }
      while (peek()==="#") docs.push("    "+memberHelper(itemDerives),...comments("    "));
      const variant = ident();
      const shape=take("{")?new Map<string,string>():undefined;
      const fields=shape?namedFields(false,itemDerives,false,shape):[];
      if(shapes.has(variant))throw SyntaxError("重複列舉變體 "+variant);
      shapes.set(variant,shape);
      let value: string | undefined;
      if (take("=")) {
        const negative=take("-");
        value=integerText(tokens[pos++]);
        if (value===undefined) throw new SyntaxError("列舉值需要安全整數");
        if (negative) value="-"+value;
      }
      variants.push({ name: variant, docs, fields, value });
      if (!take(",")) {
        expect("}");
        break;
      }
    }
    if (generics) {
      if (!variants.length || variants.some(v=>!v.fields.length)) throw new SyntaxError("泛型列舉需要具名欄位");
      layouts.set(name,"payload");
      associated=undefined;
      associatedOwner="Self";
      inSignature=false;
      regionsInScope.clear();
    }
    const layout = layouts.get(name);
    if (layout && variants.some(v => v.value !== undefined)) {
      throw new SyntaxError("帶資料的列舉尚不支援指定數值");
    }
    const impl=!generics&&layout==="payload"?enumImplStart(tokens,pos,name):-1;
    if (layout === "payload"&&impl<0) {
      imports.add("type Tagged");
      const lines = [`export enum ${name} {`];
      for (const [i, v] of variants.entries()) {
        lines.push(...v.docs, "    " + v.name + (i === variants.length - 1 ? "" : ","));
      }
      lines.push(...trailingDocs,"}", "", `export type ${name}Value${generics} = Tagged<typeof ${name}, {`);
      for (const v of variants) lines.push("    " + v.name + ": {", ...v.fields, "    },");
      return [...lines, "}>;"].join("\n");
    }
    if (!layout&&!generics&&!nested.length) {
      const methods=enumSymbols(tokens,pos,name,variants.map(v=>v.name),uses,resolveUse);
      if (methods) {
        const symbols=directives.enumSymbols??={modules:new Set(),methods:new Set(),aliases:new Map()};
        for (const module of methods.modules) symbols.modules.add(module);
        for (const id of methods.methods) {
          if (symbols.methods.has(id)||bindings.has(id)&&!methods.modules.has(id))
            throw SyntaxError("conflicting enum method "+id);
          symbols.methods.add(id);
        }
        for (const result of methods.results) typeUses.set(result,new Set([...typeUses.get(result)??[],0]));
        for (;pos<methods.end;pos++) erasedPositions.add(pos);
        return unitEnum(name,variants,trailingDocs)+"\n\n"+methods.ts;
      }
    }
    if (layout!=="mixed"&&impl<0) return unitEnum(name,variants,trailingDocs);
    const lines = [`export const ${name} = {`];
    for (const [i, variant] of variants.entries()) {
      lines.push(...variant.docs);
      if (variant.fields.length) {
        for(const field of variant.fields){
          const nested=field.match(/:\s*(\w+)Value,$/)?.[1];
          if(nested&&layouts.get(nested)==="payload")nestedPayloads.add(name+"."+variant.name);
        }
        lines.push(`    ${variant.name}: ${i} as Tag<${i}, {`, ...variant.fields, "    }>,");
      } else lines.push(`    ${variant.name}: ${i},`);
    }
    lines.push(...trailingDocs);
    if(impl>=0){
      const end=groupEnd(tokens,impl+2),docs=tokens.slice(pos,impl);
      if(!nested.length&&tokens.slice(impl+3,end).includes("chars")){
        const factory=characterFactory(name,shapes,tokens.slice(impl+2,end),resolveUse,uses,bindings,
          rs=>translateItems(rs,compatPath));
        if(factory){
          if(!hoisted.includes(factory.dependency))hoisted.push(factory.dependency);
          typeUses.set(factory.type,new Set([...typeUses.get(factory.type)??[],0]));
          lifetimeUses.set(factory.type,new Set([...lifetimeUses.get(factory.type)??[],0]));
          for(;pos<end;pos++)erasedPositions.add(pos);
          imports.add("Chars");
          const members=["export const "+name+" = {"],values=["export type "+name+"Value ="];
          for(const [i,v] of variants.entries()){
            members.push(...v.docs,"    "+v.name+": "+i+",");
            const missing=factory.slots.filter(k=>!shapes.get(v.name)?.has(k));
            values.push("    | { tag: "+i+",",...missing.map(k=>"        "+k+": undefined,"),...v.fields,"    }");
          }
          return [...members,...trailingDocs,...docs,...factory.lines,"} as const;",values.join("\n")+";"].join("\n");
        }
      }
      const builtins=["bool","Option","None","matches"];
      if([...builtins,"Enum","Tag",name+"Value"].some(id=>bindings.has(id))||
         resolveUse!==bootstrapUse&&!resolveUse.standardPrelude?.(nested,builtins,typeGlobs))
        throw SyntaxError("無法確認列舉方法使用的標準型別或巨集 "+name);
      const {methods,ts}=enumPredicates(name,shapes,tokens.slice(impl+3,end-1),imports);
      receiverMethods.set(name,methods);
      enumTypes.set(name+"Value",name);
      pos=end;
      if(prelude.delete("type Option<T> = T | null;"))imports.add("Option");
      prelude.delete("type bool = boolean;");
      imports.add("bool");
      imports.add("Tag");
      imports.add("Enum");
      return [...lines,"} as const;","",...docs,ts].join("\n");
    }
    imports.add("type Tag");
    imports.add("type Variant");
    lines.push("} as const;", `export type ${name} = Variant<typeof ${name}>;`);
    return lines.join("\n");
  }

  function parameters(receiver = false,docs?:Map<number,string[]>,mutables?:Set<string>,free=false): string[] {
    iterators.clear();
    paramsByName.clear();
    locals.clear();
    expect("(");
    const params: string[] = [];
    if (receiver) {
      if (!standardSelf || peek()!=="self") {
        expect("&");
        take("mut");
      }
      expect("self");
      if (!take(",")) {
        expect(")");
        return params;
      }
    }
    while (!take(")")) {
      if (docs && peek()?.startsWith("//")) {
        docs.set(params.length,comments("        "));
        if (take(")")) break;
      }
      const mutable=take("mut");
      const param = free && identifierToken(peek()) ? identifierName(tokens[pos++]).normalize("NFC") : ident();
      if(free && paramsByName.has(param))throw new SyntaxError("重複的參數 "+param);
      if (mutable) mutables?.add(param);
      expect(":");
      const rustType = peek();
      const ty = type();
      const base=rustType==="&" && ty!=="str" ? ty.split("<")[0] : rustType;
      paramsByName.set(param,enumTypes.get(ty) ?? base);
      params.push((free?scalarName(param):param) + ": " + ty);
      if (!take(",")) {
        expect(")");
        break;
      }
    }
    return params;
  }

  // Keep Rust's field and method names on a class. Only accept predicates
  // over verified unit variants, complete factories and record conversions.
  let recordMethodsActive=false;
  const conversionsToCheck:{target:string;fields:Map<string,string>}[]=[];
  function predicateClass(name:string,definition:string) {
    const fields=recordFields.get(name)!;
    const used=new Set([...fields.keys(),"constructor","prototype","__proto__","name","length"]);
    if (bindings.has("Object") || fields.has("__proto__") || fields.has("constructor"))
      throw new SyntaxError("類別名稱衝突 "+name);
    const lines=[definition.replace("export interface ","export class ").replace(/\n}$/,"")
      .replace(/^    (\w+): (.*?),?$/gm,"    public $1!: $2;"),"    private constructor() {}"];
    const binding=(id:string)=>uses.find(u=>!u.glob && !u.vis && u.local===id);
    function variant(ty?:string) {
      const owner=ident(),u=binding(owner);
      expect("::");
      const id=ident();
      if ((ty!==owner && ty!=="Variant<typeof "+owner+">") || !u || !resolveUse.unitMember?.(u,id))
        throw new SyntaxError("無效的單元變體 "+owner+"::"+id);
      return owner+"."+id;
    }
    function predicate() {
      const negated=take("!"),matches=take("matches");
      if (matches) sequence("!","(");
      else if (negated) throw new SyntaxError("預期 matches!");
      sequence("self",".");
      const field=ident(),ty=fields.get(field),value="this."+field;
      if (!matches) {
        const op=take("!=") ? "!==" : (expect("=="),"===");
        return value+" "+op+" "+variant(ty);
      }
      expect(",");
      take("|");
      const cases:string[]=[];
      do cases.push(value+" === "+variant(ty)); while (take("|"));
      take(",");
      expect(")");
      const test=cases.join(" || ");
      return negated ? "!("+test+")" : test;
    }
    function factory() {
      if (!take("Self")) expect(name);
      expect("{");
      const remaining=new Map(fields),values:string[]=[];
      while (!take("}")) {
        const field=ident(),ty=remaining.get(field);
        if (!ty) throw new SyntaxError("未知或重複的建構欄位 "+field);
        remaining.delete(field);
        expect(":");
        let value:string;
        if (ty==="u32" && !bindings.has(ty) && take("0")) value="0";
        else if (ty.startsWith(peek()+"<") && tokens[pos+2]==="new") {
          const id=ident(),u=binding(id);
          if (!u) throw new SyntaxError("無法確認空向量 "+id);
          sequence("::","new","(",")");
          (directives.emptyVectors ??= new Set()).add(id);
          value=id+".new()";
        } else value=variant(ty);
        values.push("            "+field+": "+value+",");
        if (!take(",")) { expect("}"); break; }
      }
      if (remaining.size) throw new SyntaxError("缺少建構欄位 "+[...remaining.keys()]);
      return ["Object.assign(new "+name+"(), {",...values,"        })"].join("\n");
    }
    while (peek()==="impl" && tokens[pos+1]===name && tokens[pos+2]==="{") {
      pos+=3;
      while (!take("}")) {
        lines.push(...comments("    "));
        if (take("}")) break;
        sequence("pub","fn");
        const method=ident();
        if (used.has(method) || tsName(method)!==method) throw new SyntaxError("方法名稱衝突 "+method);
        used.add(method);
        expect("(");
        const borrowed=take("&"),receiver=take("self");
        const args=new Map<string,string>();
        if (receiver && take(",")) while (peek()!==")") {
          const arg=ident();
          if (args.has(arg) || tsName(arg)!==arg) throw new SyntaxError("無效的參數 "+arg);
          expect(":");
          args.set(arg,type());
          if (!take(",")) break;
        }
        sequence(")","->");
        const result=ident();
        expect("{");
        let body:string;
        if (borrowed && receiver && !args.size && result==="bool") {
          prelude.add("type bool = boolean;");
          body=predicate();
        } else if (!receiver && !borrowed && result==="Self") body=factory();
        else if (receiver && !borrowed && localTypes.has(result) && result!==name) {
          sequence(result,"{");
          const target=new Map<string,string>(),values:string[]=[];
          while (!take("}")) {
            const id=ident();
            if (target.has(id) || id==="__proto__") throw new SyntaxError("無效的轉換欄位 "+id);
            if (take(":")) {
              expect("self");
              target.set(id,name);
              values.push(id+": this");
            } else {
              const ty=args.get(id);
              if (!ty) throw new SyntaxError("無法確認轉換欄位 "+id);
              target.set(id,ty);
              values.push(id);
            }
            if (!take(",")) { expect("}"); break; }
          }
          conversionsToCheck.push({target:result,fields:target});
          body="{ "+values.join(", ")+" }";
        } else throw new SyntaxError("未支援的結構方法 "+method);
        expect("}");
        const params=[...args].map(([id,ty])=>id+": "+ty).join(", ");
        lines.push("    public "+(receiver ? "" : "static ")+method+"("+params+"): "+
          (receiver ? result : name)+" {","        return "+body+";","    }");
      }
    }
    return [...lines,"}"].join("\n");
  }

  // A field-shorthand constructor can keep Rust's Type.new(...) call sites.
  function sharedRecordImpl(name:string,fields:Map<string,string>):string {
    const helpers=["Some","None","Option","Struct"];
    if (helpers.some(id=>bindings.has(id)) || !resolveUse.standardPrelude?.([],helpers,privateGlobs) ||
        fields.has("__proto__") || fields.has("constructor"))
      throw new SyntaxError("共享結構名稱衝突 "+name);
    imports.add("Struct");
    sequence(name,"{","pub","fn","new");
    const params=parameters();
    const args=new Map(params.map(p=>[p.split(": ")[0],p.split(": ")[1]]));
    if (args.size!==params.length || args.has(name) || args.has("Some"))
      throw new SyntaxError("建構參數衝突 "+name);
    function literal(init:boolean):string {
      sequence("->","Self","{");
      if (!take("Self")) expect(name);
      expect("{");
      const entries:string[]=[],remaining=new Map(fields);
      while (!take("}")) {
        const field=ident(),ty=remaining.get(field);
        if (!ty) throw new SyntaxError("未知或重複欄位 "+field);
        remaining.delete(field);
        if (init && peek()!==":" && args.get(field)===ty) entries.push(field);
        else {
          expect(":");
          if (init && take("Some")) {
            expect("(");
            const arg=ident();
            expect(")");
            if (!args.has(arg) || ty!=="Option<"+args.get(arg)+">") throw new SyntaxError("Some 型別不符 "+field);
            imports.add("Some");
            entries.push(field+": Some("+arg+")");
          } else if (!init && ty.startsWith("Option<") && take("None")) {
            imports.add("None");
            entries.push(field+": None");
          } else if (!init && sharedBytes.has(peek()) && ty===peek()+"<[u8]>") {
            erasedPositions.add(pos);
            const arc=ident();
            sequence("::","clone","(","&","self",".",field,")");
            entries.push(field+": "+arc+".clone(this."+field+")");
          } else {
            const binding=uses.find(u=>u.local===ty && !u.glob);
            if (init || !binding || resolveUse.standardIdentity?.(binding)!=="copyEnum")
              throw new SyntaxError("無法確認 Copy 欄位 "+field);
            sequence("self",".",field);
            entries.push(field+": this."+field);
          }
        }
        if (!take(",")) { expect("}"); break; }
      }
      if (remaining.size) throw new SyntaxError("缺少結構欄位 "+name);
      expect("}");
      return "        return new "+name+"({ "+entries.join(", ")+" });";
    }
    const lines=["export class "+name+" extends Struct {",
      "    public static new("+params.join(", ")+") {",literal(true),"    }"];
    const methods=new Set([...fields.keys(),"constructor","__proto__"]);
    while (!take("}")) {
      lines.push(...comments("    "));
      sequence("pub","fn");
      const method=ident();
      if (methods.has(method)) throw new SyntaxError("方法名稱衝突 "+method);
      methods.add(method);
      sequence("(","&","self",")");
      lines.push("    public "+method+"() {",literal(false),"    }");
    }
    return [...lines,"}"].join("\n");
  }

  function constructorItem(name: string): string {
    const record=recordFields.get(name);
    if (record && !nested.length && tokens[pos+5]==="<" && resolveUse.recordIndex && resolveUse.vectorField?.(nested)) {
      const factory=vectorRecord(tokens,pos,name,record,resolveUse.recordIndex(),uses);
      if (factory) {
        for (const id of factory.selected) boundImports.add(id);
        for (let i=pos+2;i<factory.headerEnd;i++) erasedPositions.add(i);
        for (const line of factory.imports) prelude.add(line);
        for (const id of factory.runtime) imports.add(id);
        pos=factory.end;
        return factory.code;
      }
    }
    if (record && sharedBytes.size && [...sharedBytes].some(id=>[...record.values()].includes(id+"<[u8]>")))
      return sharedRecordImpl(name,record);
    sequence(name,"{");
    pos=readVisibility(tokens,pos).end;
    take("const");
    sequence("fn","new");
    const params = parameters();
    expect("->");
    if (!take("Self")) expect(name);
    expect("{");
    if (!take("Self")) expect(name);
    expect("{");
    const fields: string[] = [];
    while (!take("}")) {
      const field = ident();
      if (!paramsByName.has(field)) throw new SyntaxError("建構欄位缺少同名參數");
      fields.push(field);
      if (!take(",")) {
        expect("}");
        break;
      }
    }
    expect("}");
    expect("}");
    // Reassigned records need a stable runtime class across recursive calls.
    if (concrete?.has(name)) {
      const args=params.map(p=>p.split(":")[0].trim());
      if (args.length!==fields.length || fields.some((field,i)=>field!==args[i]))
        throw new SyntaxError("建構欄位順序與參數不符 "+name);
      return [
        `export class ${name} {`,
        `    constructor(${params.map(p=>"public "+p).join(", ")}) {}`,
        `    static new(${params.join(", ")}): ${name} {`,
        `        return new ${name}(${args.join(", ")});`,
        "    }",
        "}",
      ].join("\n");
    }
    // Keep distinct static call targets for Bun AOT. The interface supplies
    // the fields and the factory still returns an ordinary JS object.
    return [
      `export abstract class ${name} {`,
      `    static new(${params.join(", ")}): ${name} {`,
      `        return { ${fields.join(", ")} };`,
      "    }",
      "}",
    ].join("\n");
  }

  function sequence(...parts: string[]) {
    for (const part of parts) expect(part);
  }

  function lifetime() {
    sequence("<", "'", "a", ">");
  }

  function debugCfg() {
    sequence("#", "[", "cfg", "(", "debug_assertions", ")", "]");
  }

  function visibility() {
    expect("pub");
    if (take("(")) sequence("crate", ")");
  }

  function comments(indent: string): string[] {
    const lines = [];
    while (peek()?.startsWith("//")) lines.push(indent + tokens[pos++]);
    return lines;
  }

  // Rust permits a field and method with the same name. Keep prev() callable.
  function fieldName(name: string) {
    return name === "prev" ? "_prev" : name;
  }

  function cursorFactory(fields: Set<string>): string[] {
    const params = parameters();
    sequence("->", "Cursor");
    lifetime();
    sequence("{", "Cursor", "{");
    const values = [];
    const remaining = new Set(fields);
    while (!take("}")) {
      if (peek() === "#") debugCfg();
      const field = ident();
      if (!remaining.delete(field)) throw new SyntaxError("未知或重複的 Cursor 欄位");
      if (take(":")) {
        let value = atom();
        if (value === "input.len()" || value === "input.chars()") value = "str(input)" + value.slice(5);
        values.push(fieldName(field) + ": " + value);
      } else {
        if (!paramsByName.has(field)) throw new SyntaxError("建構欄位缺少同名參數");
        values.push(field);
      }
      expect(",");
    }
    if (remaining.size) throw new SyntaxError("Cursor 初始化缺少欄位");
    expect("}");
    return [
      `    static new(${params.join(", ")}): Cursor {`,
      `        return Object.assign(new Cursor(), { ${values.join(", ")} });`,
      "    }",
    ];
  }

  function cursorExpr(): string {
    if (take("match")) return optionMatch();
    const value = atom();
    if (value === "self.chars.as_str().len()") return "self.chars.len()";
    if (value === "self.chars.as_str().is_empty()") return "str(self.chars.as_str()).is_empty()";
    if (value === "self.prev") return "self._prev";
    return value.replace(/\.next\(\)\.unwrap_or\((\w+)\)$/, ".next_or($1)");
  }

  function optionMatch(): string {
    let value = atom();
    sequence("{", "Some", "(");
    const binding = ident();
    sequence(")", "=>");
    let some = atom();
    sequence(",", "None", "=>");
    const none = atom();
    take(",");
    expect("}");
    // Let the cursor reuse its remaining UTF-8 length for a matched suffix.
    const search=/^memchr\.memchr\((\w+), str\(self\.as_str\(\)\)\.as_bytes\(\)\)$/.exec(value);
    if (search && some==="str(self.as_str(), "+binding+").chars()") {
      value="memchr.memchr("+search[1]+", str(self.as_str()).as_bytes_view())";
      some="self.chars.as_str_from("+binding+").chars()";
    }
    imports.add("match");
    return `match(${value}, {\n            Some: (${binding}) => ${some},\n            None: () => ${none},\n        })`;
  }

  function taggedLiteral(returned=false): string {
    const tag = path();
    expect("{");
    const fields = ["tag: " + tag],keys:string[]=[],values:string[]=[];
    while (!take("}")) {
      const field = ident();
      const value=take(":")?guard():field;
      keys.push(field);
      values.push(value);
      fields.push(value===field?field:field+": "+value);
      if (!take(",")) {
        expect("}");
        break;
      }
    }
    if(nominalPayloads&&returned&&keys.length===2&&nestedPayloads.has(tag)){
      const name="$"+tag.replaceAll(".","_");
      const order=payloadOrder.get(tag)??keys;
      payloadOrder.set(tag,order);
      if(order[0]===order[1]||keys.some(k=>!order.includes(k)))throw SyntaxError("inconsistent payload "+tag);
      prelude.add(`export class ${name}<T extends number,A,B> { constructor(readonly tag:T,readonly ${order[0]}:A,readonly ${order[1]}:B){} }`);
      // Keep the Rust initializer order even when field order differs.
      if(keys[0]!==order[0])return "((a,b)=>new "+name+"("+tag+", b, a))("+values.join(", ")+")";
      return "new "+name+"("+tag+", "+values.join(", ")+")";
    }
    return "{ " + fields.join(", ") + " }";
  }

  function tokenValue(): string {
    if (peek()==="Some" || peek()==="None" || !/^[A-Z]/.test(peek())) return atom();
    if (tokens[pos + 1] === "{" || (tokens[pos + 1] === "::" && tokens[pos + 3] === "{")) {
      return taggedLiteral(true);
    }
    return path(true);
  }

  function guard(): string {
    const negated = take("!");
    let test: string;
    if (take("matches")) {
      sequence("!", "(");
      const value = atom();
      expect(",");
      if (isChar(peek())) {
        const choices = [character()];
        while (take("|")) choices.push(character());
        test = "[" + choices.join(", ") + "].includes(" + value + ")";
        if (negated) test = "!" + test;
      } else {
        test = value + (negated ? " !== " : " === ") + tokenValue();
      }
      expect(")");
    } else {
      test = (negated ? "!" : "") + atom();
      if (test.endsWith(".is_ascii_digit()")) {
        imports.add("is_ascii_digit");
        test = (negated ? "!" : "") + "is_ascii_digit(" + test.slice(negated?1:0,-".is_ascii_digit()".length) + ")";
      }
      if (take("!=")) test += " !== " + atom();
      else if (take("==")) test += " === " + atom();
      else if (take("<")) { expect("="); test += " <= " + atom(); }
    }
    if (take("&&")) return test + " && " + guard();
    if (take("||")) return test + " || " + guard();
    return test;
  }

  const isChar = (s: string) => s?.length > 2 && s.startsWith("'") && s.endsWith("'");
  function character(): string {
    if (!isChar(peek())) throw new SyntaxError("預期字元常值");
    return tokens[pos++];
  }

  // Only group adjacent, unguarded char => Unit arms. Preserve guard priority.
  type CaseAlias={local:string; owner?:string};
  function unitCases(subject: string, indent: string, alias:CaseAlias): string[] {
    const cases = [];
    while (isChar(peek()) && tokens[pos + 1] === "=>" &&
           /^[A-Z]\w*$/.test(tokens[pos + 2]) && tokens[pos + 3] === ",") {
      const key = character();
      expect("=>");
      const name=ident(), owner=variantOwner(name);
      alias.owner ??= owner;
      const value=owner ? (owner===alias.owner ? alias.local : tsName(owner))+"."+name : tsName(name);
      cases.push(indent + "    case " + key + ": return " + value + ";");
      expect(",");
    }
    return cases.length ? [indent + "switch (" + subject + ") {", ...cases, indent + "}"] : [];
  }

  function letSomeElse(indent: string): string[] {
    sequence("Some", "(");
    const name = ident();
    sequence(")", "=");
    const value = atom();
    sequence("else", "{");
    let exit: string;
    if (take("break")) exit = "break";
    else {
      expect("return");
      exit = "return " + atom();
    }
    sequence(";", "}", ";");
    return [indent + "const " + name + " = " + value + ";", indent + "if (" + name + " === null) " + exit + ";"];
  }

  // Two character lookaheads and an optional callback. Only accept
  // Some bindings that narrow the existing callback without renaming it.
  function lookaheadMatch(indent:string):string[] {
    expect("(");
    const first=atom();
    expect(",");
    const second=atom();
    expect(",");
    const callback=ident();
    sequence(")","{");
    const lines=[indent+"const first = "+first+", second = "+second+";"];
    while (!take("_")) {
      const patterns:string[]=[];
      do {
        expect("(");
        const tests:string[]=[];
        for (const name of ["first","second"]) {
          if (!take("_")) tests.push(name+" === "+character());
          expect(",");
        }
        if (!take("_")) {
          sequence("Some","(",callback,")");
          tests.push(callback+" !== null");
        }
        expect(")");
        if (!tests.length) throw new SyntaxError("空的游標條件");
        patterns.push(tests.join(" && "));
      } while (take("|"));
      sequence("=>","{");
      lines.push(indent+"if ("+patterns.join(" || ")+") {",...tokenBlock(indent+"    "),indent+"}");
      expect("}");
      take(",");
    }
    expect("=>");
    lines.push(indent+"return "+tokenValue()+";");
    sequence(",","}");
    return lines;
  }

  // Scalar patterns in statement matches and tail matches. Bind the subject
  // once so that peek/consume expressions are never repeated by the guards.
  function scalarMatch(indent: string): string[] {
    const subject = atom();
    expect("{");
    const lines: string[] = [];
    const name = subject.includes("(") ? "c" : subject;
    if (name !== subject) lines.push(indent + "const " + name + " = " + subject + ";");
    let prefix = "";
    while (!take("}")) {
      lines.push(...comments(indent));
      if (take("_")) {
        expect("=>");
        if (take("{")) {
          lines.push(indent+prefix+"{",...tokenBlock(indent+"    "),indent+"}");
          expect("}");
        } else if (take("(")) expect(")");
        else if (take("break")) lines.push(indent + prefix + "break;");
        else {
          take("return");
          lines.push(indent + prefix + "return " + tokenValue() + ";");
        }
        take(",");
        expect("}");
        break;
      }
      const options: string[] = [],ranges:string[]=[];
      if (isChar(peek())) {
        do {
          const first=character();
          if(take("..")){
            expect("=");
            ranges.push(name+" >= "+first+" && "+name+" <= "+character());
          }else options.push(first);
        } while (take("|"));
      } else if (/^[A-Z_]+$/.test(peek())) options.push(ident());
      else expect(name);
      let test = options.length > 1 ? "[" + options.join(", ") + "].includes(" + name + ")"
        : options.length ? name + " === " + options[0] : "";
      if(ranges.length) test="("+[...ranges,test].filter(Boolean).join(" || ")+")";
      if (take("if")) {
        const filter = guard();
        test = test ? test + " && (" + filter + ")" : filter;
      }
      if (!test) throw new SyntaxError("字元分支缺少守衛");
      expect("=>");
      const head = indent + prefix + "if (" + test + ") ";
      if (take("{")) {
        lines.push(head + "{", ...tokenBlock(indent + "    "), indent + "}");
        expect("}");
        take(",");
      } else {
        lines.push(head + (take("break")?"break;":"return " + tokenValue() + ";"));
        expect(",");
      }
      prefix = "else ";
    }
    return lines;
  }

  // Statements in token-producing blocks. A Rust tail expression returns from
  // the current method or from the immediately invoked match expression.
  function tokenBlock(indent: string): string[] {
    const lines = enterBlock(indent);
    const inner = indent + "    ";
    while (peek() !== "}") {
      lines.push(...comments(indent));
      if (peek() === "}") break;
      if (peek() === "use") skipUse();
      else if (take("break")) {
        expect(";");
        lines.push(indent+"break;");
      } else if (take("debug_assert")) {
        imports.add("debug_assert");
        sequence("!", "(");
        lines.push(indent + "debug_assert(" + guard() + ");");
        sequence(")", ";");
      } else if (take("return")) {
        lines.push(indent + (peek() === ";" ? "return;" : "return " + tokenValue() + ";"));
        expect(";");
      } else if (take("loop")) {
        expect("{");
        lines.push(indent+"while (true) {", ...tokenBlock(inner),indent+"}");
        expect("}");
      } else if (take("match")) {
        lines.push(...(peek()==="("?lookaheadMatch(indent):scalarMatch(indent)));
      } else if (take("let")) {
        if (peek() === "Some") {
          lines.push(...letSomeElse(indent));
          continue;
        }
        const mutable = take("mut");
        const name = ident();
        expect("=");
        const init = indent + (mutable ? "let " : "const ") + name + " = ";
        if (take("if")) {
          const condition=guard();
          expect("{");
          lines.push(init+"(() => {",inner+"if ("+condition+") {",...tokenBlock(inner+"    "));
          sequence("}","else","{");
          lines.push(inner+"} else {",...tokenBlock(inner+"    "),inner+"}",indent+"})();");
          expect("}");
        } else if (peek()==="match" && tokens[pos+2]===".") {
          pos++;
          lines.push(init+"(() => {",...scalarMatch(inner),indent+"})();");
        } else if (take("match")) {
          const subject = ident();
          const alias:CaseAlias={local:tokens.includes("K") ? "$K" : "K"};
          const arms=charArms(subject,inner,alias);
          const result=alias.owner ? ": "+tsName(alias.owner) : "";
          lines.push(init + "(()"+result+" => {", ...arms, indent + "})();");
        } else {
          const value = tokens[pos + 1] === "{" ? taggedLiteral() + " as const" : guard();
          lines.push(init + value + ";");
        }
        expect(";");
      } else if (peek() === "if" || peek() === "while") {
        const keyword = tokens[pos++];
        if (keyword === "while" && take("let")) {
          sequence("Some", "(");
          const name = ident();
          sequence(")", "=");
          lines.push(indent + "while (true) {", inner + "const " + name + " = " + atom() + ";",
            inner + "if (" + name + " === null) break;");
        } else lines.push(indent + keyword + " (" + guard() + ") {");
        expect("{");
        lines.push(...tokenBlock(inner));
        expect("}");
        if (take("else")) {
          expect("{");
          lines.push(indent + "} else {", ...tokenBlock(inner));
          expect("}");
        }
        lines.push(indent + "}");
      } else {
        const value = tokenValue();
        if (take("|")) {
          expect("=");
          // Rust boolean |= always evaluates the RHS. Evaluate it first
          // so an effectful call is never skipped when the flag is true.
          lines.push(indent+value+" = ("+guard()+") || "+value+";");
          expect(";");
        } else if (take("||")) {
          lines.push(indent+"return "+value+" || "+guard()+";");
          break;
        } else if (peek()==="=" || (["+", "-"].includes(peek()) && tokens[pos+1]==="=")) {
          const op=peek()==="="?"":tokens[pos++];
          expect("=");
          lines.push(indent + value + " "+op+"= " + atom() + ";");
          expect(";");
        } else if (take(";")) lines.push(indent + value + ";");
        else {
          lines.push(indent + "return " + value + ";");
          break;
        }
      }
    }
    frames.shift();
    return lines;
  }

  function nestedMatch(indent: string): string[] {
    const lines = [];
    if (!take("(")) {
      lines.push(indent + "switch (" + atom() + ") {");
      expect("{");
      while (!take("}")) {
        const label = take("_") ? "default" : "case " + character();
        expect("=>");
        lines.push(indent + "    " + label + ": return " + tokenValue() + ";");
        expect(",");
      }
      return [...lines, indent + "}"];
    }
    const first = atom();
    expect(",");
    const second = atom();
    sequence(")", "{");
    // Match a pair of lookahead characters, evaluating each operand once.
    const start = pos;
    expect("(");
    character();
    expect(",");
    const binding = ident();
    pos = start;
    lines.push(indent + "const first = " + first + ", " + binding + " = " + second + ";");
    while (!take("_")) {
      const tests = [];
      do {
        expect("(");
        tests.push("first === " + character());
        expect(",");
        if (!take("_")) expect(binding);
        expect(")");
      } while (take("|"));
      let test = tests.join(" || ");
      if (take("if")) test = (tests.length > 1 ? "(" + test + ")" : test) + " && " + guard();
      sequence("=>", "{");
      lines.push(indent + "if (" + test + ") {", ...tokenBlock(indent + "    "), indent + "}");
      expect("}");
    }
    expect("=>");
    lines.push(indent + "return " + tokenValue() + ";");
    sequence(",", "}");
    return lines;
  }

  function charArms(subject: string, indent: string,alias:CaseAlias): string[] {
    expect("{");
    const lines = [...comments(indent)];
    const binding = peek();
    if (!/^[a-z_]\w*$/.test(binding) || tokens[pos + 1] !== "if") {
      throw new SyntaxError("字元 match 需要第一個守衛的綁定");
    }
    if (binding !== subject) lines.push(indent + "const " + binding + " = " + subject + ";");
    while (true) {
      lines.push(...comments(indent));
      const previous=alias.owner;
      const cases = unitCases(binding, indent,alias);
      if (cases.length) {
        if (!previous && alias.owner) lines.push(indent + "const "+alias.local+" = "+tsName(alias.owner)+";");
        lines.push(...cases);
        continue;
      }
      if (take("_")) {
        expect("=>");
        lines.push(indent + "return " + tokenValue() + ";");
        sequence(",", "}");
        return lines;
      }
      let test = "";
      if (isChar(peek())) test = binding + " === " + character();
      else {
        expect(binding);
        if (take("@")) {
          const low = character();
          sequence("..", "=");
          test = binding + " >= " + low + " && " + binding + " <= " + character();
        }
      }
      if (take("if")) test += (test ? " && " : "") + guard();
      if (!test) throw new SyntaxError("缺少 match 分支條件");
      expect("=>");
      const prefix = indent + "if (" + test + ") ";
      if (take("{")) {
        lines.push(prefix + "{", ...tokenBlock(indent + "    "), indent + "}");
        expect("}");
      } else if (take("match")) {
        lines.push(prefix + "{", ...nestedMatch(indent + "    "), indent + "}");
        expect(",");
      } else {
        lines.push(prefix + "return " + tokenValue() + ";");
        expect(",");
      }
    }
  }

  function cursorBody(): string[] {
    const lines = ["const self = this;", ...comments("")];
    if (peek() === "let" && tokens[pos + 1] === "Some") return [...lines, ...tokenBlock("")];
    if (peek() === "{") {
      expect("{");
      lines.push("return " + cursorExpr() + ";");
      expect("}");
      return lines;
    }
    while (take("let")) {
      const mutable = take("mut");
      const name = ident();
      expect("=");
      const value = cursorExpr();
      const optional = take("?");
      expect(";");
      lines.push(`${mutable ? "let" : "const"} ${name} = ${value};`);
      if (optional) {
        // next()? followed by a debug-only update and Some(c).
        if (take("{")) {
          sequence("self", ".", "prev", "=", name, ";", "}");
          lines.push(`if (${name} !== null) self._prev = ${name};`);
        }
        sequence("Some", "(", name, ")");
        lines.push("return " + name + ";");
        return lines;
      }
    }
    while (peek() !== "}") {
      if (take("while")) {
        lines.push(`while (${condition()}) {`);
        expect("{");
        while (!take("}")) {
          lines.push("    " + atom() + ";");
          expect(";");
        }
        lines.push("}");
        continue;
      }
      if (take("(")) {
        const left = cursorExpr();
        expect("-");
        const right = cursorExpr();
        sequence(")", "as", "u32");
        lines.push(`return ${left} - ${right};`);
        break;
      }
      const expr = cursorExpr();
      if (take("=")) {
        lines.push(expr + " = " + cursorExpr() + ";");
        if (peek() !== "}") expect(";");
      } else if (take(";")) lines.push(expr + ";");
      else {
        lines.push("return " + expr + ";");
        break;
      }
    }
    return lines;
  }

  // Translate the debug configuration of rustc_lexer's lifetime-bound Cursor.
  function cursorItem(): string {
    expect("Cursor");
    lifetime();
    expect("{");
    const lines = ["export interface Cursor {"];
    const fields = new Set<string>();
    while (peek() !== "}") {
      lines.push(...comments("    "));
      if (peek() === "pub") visibility();
      if (peek() === "#") debugCfg();
      const name = ident();
      fields.add(name);
      expect(":");
      lines.push(`    ${fieldName(name)}: ${type()},`);
      expect(",");
    }
    sequence("}", "const");
    const constant = ident();
    expect(":");
    const ty = type();
    expect("=");
    const literal = atom();
    sequence(";", "impl");
    lifetime();
    expect("Cursor");
    lifetime();
    expect("{");
    // An implementation taking fn(...) callbacks needs a shared call
    // target and stable payload classes for the returned nested variants.
    const impl=tokens.slice(pos,groupEnd(tokens,pos-1)-1);
    nominalPayloads ||= impl.some((t,i)=>t==="fn"&&impl[i-1]===":"&&impl[i+1]==="(");
    lines.push("}", "", `const ${constant}: ${ty} = ${literal};`, "", "export class Cursor {", "    private constructor() {}");
    visibility();
    sequence("fn", "new");
    lines.push(...cursorFactory(fields));
    while (!take("}")) {
      lines.push("", ...comments("    "));
      const access = peek() === "pub" ? "public" : "private";
      if (access === "public") visibility();
      expect("fn");
      const method = ident();
      const declaration = partialMethods?.has(method) ?? false;
      if(!declaration){
        const start=pos-2,head=functionHeader(tokens,start);
        if(head&&tokens[head.body]==="{"){
          const end=groupEnd(tokens,head.body);
          const code=lexerMethod(tokens.slice(start,end),access,imports);
          if(code){lines.push(code);pos=end;continue;}
        }
      }
      partialSignature = true;
      const params = parameters(true);
      const result = take("->") ? ": " + type() : "";
      partialSignature = false;
      if (declaration) {
        expect(";");
        lines.push(`    ${access} ${method}(${params.join(", ")})${result} { throw Error("untranslated: ${method}"); }`);
        continue;
      }
      expect("{");
      const body = access === "private" ? ["const self = this;", ...tokenBlock("")] : cursorBody();
      lines.push(`    ${access} ${method}(${params.join(", ")})${result} {`, ...body.map(line => "        " + line), "    }");
      expect("}");
    }
    return [...lines, "}"].join("\n");
  }

  // Parse a fallible string-list conversion. Keep the match lazy and use
  // null only as the local no-match sentinel for a numeric enum.
  function vectorParser(name:string) {
    const builtins=["Vec","String","Result","Ok","Err","format"];
    if (builtins.some(id=>bindings.has(id)) || !resolveUse.standardPrelude?.(nested,builtins,privateGlobs))
      throw new SyntaxError("無法確認向量與 Result 的標準前導項目");
    const scope=new Set<string>();
    function local() {
      const id=ident();
      if (scope.has(id) || builtins.includes(id) || bindings.has(id) || tsName(id)!==id)
        throw new SyntaxError("區域名稱衝突 "+id);
      scope.add(id);
      return id;
    }
    expect("(");
    const input=local();
    sequence(":","Vec","<","String",">",")","->","Result","<","Vec","<");
    const item=ident(),binding=uses.find(u=>!u.glob && !u.vis && u.local===item);
    const members=resolveUse.unitVariants?.(item,nested,binding,privateGlobs) ?? [];
    globReferences.add(item);
    if (!members.length || (!binding && bindings.has(item)) || tsName(item)!==item)
      throw new SyntaxError("需要已匯入的無資料列舉 "+item);
    sequence(">",",","String",">","{","let","mut");
    const output=local();
    sequence(":","Vec","<",item,">","=","Vec","::","new","(",")",";");
    imports.add("Ok");
    imports.add("Err");
    imports.add("type Result");
    imports.add("type Vec");
    const lines=[
      "export function "+name+"("+input+": Vec<string>): Result<Vec<"+item+">, string> {",
      "    let "+output+": Vec<"+item+"> = [];",
    ];
    function loop(source:string,indent:string) {
      expect("for");
      const it=local();
      expect("in");
      if (source===input) {
        sequence("&",source);
        lines.push(indent+"for (const "+it+" of "+input+") {");
      } else {
        sequence(source,".","split","(");
        const sep=character();
        if (!/^'(?:[^'\\]|\\[nrt'\\])'$/u.test(sep)) throw new SyntaxError("不支援的分隔字元");
        // Bun AOT loses the element type through the split iterator.
        // Cache the native split once and use indexed string reads.
        lines.push(indent+"for (let $i = 0, $parts = "+source+".split("+sep+"); $i < $parts.length; $i++) {",
          indent+"    const "+it+" = $parts[$i];");
        expect(")");
      }
      expect("{");
      if (peek()==="for") loop(it,indent+"    ");
      else match(it,indent+"    ");
      expect("}");
      lines.push(indent+"}");
    }
    function match(subject:string,indent:string) {
      expect("let");
      const value=local();
      sequence("=","match",subject,"{");
      lines.push(indent+"const "+value+" =");
      const seen=new Set<string>();
      while (!take("_")) {
        const key=stringLiteral(),decoded=JSON.parse(key);
        if (seen.has(decoded)) throw new SyntaxError("重複的 match 字串 "+key);
        seen.add(decoded);
        expect("=>");
        const expr=atom();
        if (expr!==item+"$default()" && !members.some(member=>expr===item+"."+member))
          throw new SyntaxError("需要無資料列舉值 "+item);
        expect(",");
        lines.push(indent+"    "+subject+" === "+key+" ? "+expr+" :");
      }
      if (!seen.size) throw new SyntaxError("缺少字串比對分支");
      sequence("=>","{","return","Err","(","format","!","(");
      // Rust line continuations remove following whitespace. Only accept
      // literal text and a single captured string, never JS expressions.
      const format=JSON.parse(tokens[pos++].replace(/\\\r?\n[ \t]*/g,"")) as string;
      const parts=format.split("{"+subject+"}");
      if (parts.length!==2 || parts.some(s=>/[{}]/.test(s))) throw new SyntaxError("不支援的格式字串");
      take(",");
      sequence(")",")",";","}");
      take(",");
      sequence("}",";");
      lines.push(indent+"    null;",indent+"if ("+value+" === null) return Err("+
        JSON.stringify(parts[0])+" + "+subject+" + "+JSON.stringify(parts[1])+");");
      const unique=take("if");
      if (unique) {
        sequence("!",output,".","contains","(","&",value,")","{");
        lines.push(indent+"if (!"+output+".includes("+value+")) {");
      }
      sequence(output,".","push","(",value,")");
      take(";");
      lines.push(indent+(unique ? "    " : "")+output+".push("+value+");");
      if (unique) { expect("}"); lines.push(indent+"}"); }
    }
    loop(input,"    ");
    sequence("Ok","(",output,")","}");
    return [...lines,"    return Ok("+output+");","}"].join("\n");
  }

  // A mutable cell lets a caller observe a successful &mut write
  // without turning the enum itself into a wrapper object.
  const slotEnums=new Set<string>();
  let slotFunctions=0;
  function enumSlot(name:string) {
    expect("(");
    const slot=ident();
    sequence(":","&","mut");
    const kind=ident();
    const binding=uses.find(u=>!u.glob && u.local===kind);
    const members=resolveUse.unitVariants?.(kind,nested,binding);
    if (!members?.length || tsName(kind)!==kind || (!binding && !uses.some(u=>u.glob)))
      throw new SyntaxError("需要匯入無資料列舉 "+kind);
    expect(",");
    const input=ident();
    const helpers=["Some","None","Option","str","bool","mut"];
    if (slot===input || [slot,input].some(id=>id===kind || helpers.includes(id) || tsName(id)!==id) ||
        helpers.some(id=>bindings.has(id)) || !resolveUse.standardPrelude?.(nested,helpers))
      throw new SyntaxError("可變參數名稱衝突");
    sequence(":","Option","<","&","str",">");
    take(",");
    sequence(")","->","bool","{");
    const assigned=take("*");
    if (assigned) sequence(slot,"=");
    sequence("match",input,"{");
    const lines=["export function "+name+"("+slot+": mut<"+kind+">, "+input+": Option<str>): bool {"];
    const seen=new Set<string|null>();
    while (true) {
      lines.push(...comments("    "));
      if (take("_")) break;
      const first=!seen.size;
      const tests:string[]=[];
      function add(key:string|null) {
        if (seen.has(key)) throw new SyntaxError("重複的選項分支");
        seen.add(key);
        imports.add(key===null ? "None" : "Some");
        tests.push((key===null ? "None" : "Some("+JSON.stringify(key)+")")+" === "+input);
      }
      do {
        if (take("None")) add(null);
        else {
          sequence("Some","(");
          do { add(JSON.parse(stringLiteral())); } while (take("|"));
          expect(")");
        }
      } while (take("|"));
      expect("=>");
      const block=take("{");
      if (!assigned) sequence("*",slot,"=");
      sequence(kind,"::");
      const member=ident();
      if (!members.includes(member)) throw new SyntaxError("列舉不存在的變體 "+kind+"::"+member);
      if (block) sequence(";","true","}");
      if (!take(",") && !block) throw new SyntaxError("match 分支缺少逗號");
      lines.push("    "+(first ? "" : "else ")+"if ("+tests.join(" || ")+") "+slot+".value = "+kind+"."+member+";");
    }
    expect("=>");
    const early=take("return");
    expect("false");
    take(",");
    expect("}");
    if (assigned) expect(";"); else take(";");
    if (early) expect("true");
    expect("}");
    if (!seen.size || (!early && assigned)) throw new SyntaxError("無效的選項回傳");
    imports.add("type mut");
    imports.add("type Option");
    imports.add("type str");
    imports.add("type bool");
    slotEnums.add(kind);
    globReferences.add(kind);
    slotFunctions++;
    return [...lines,"    else return false;","    return true;","}"].join("\n");
  }

  // Only construct a lookup when the parameter and the block glob name
  // the same imported enum and the entire body has literal, disjoint arms.
  function importedCases(startFn:number,name:string,params:string[],result:string) {
    if (nested.length || result!=="bool" || params.length!==1 || tokens[pos]!=="{" || tokens[pos+1]!=="use" ||
        tokens.includes("cases") || tokens.includes("const") || tokens.includes("static") || bindings.has("bool")) return;
    const [param,owner]=params[0].split(": ");
    if (!owner.includes(".") || paramsByName.get(param)!==owner || param===owner.split(".")[0]) return;
    const local:Directives={uses:[],modules:[]};
    const start=readDirective(tokens,pos+1,local),glob=local.uses[0];
    if (local.uses.length!==1 || !glob.glob || glob.vis ||
        tokens.slice(start,start+3).join(" ")!=="match "+param+" {") return;
    const parsed=literalArms(tokens,start+3,true);
    if (!parsed || !parsed.arms.some(a=>a.names.length>1)) return;
    const members=resolveUse.unitVariants?.(owner,nested,glob);
    if (!members || members.includes(param) || members.includes("__proto__")) return;
    const remaining=new Set(members);
    const entries=[];
    for (const {names,value} of parsed.arms) {
      if (!names.every(n=>remaining.delete(n))) return;
      entries.push("    "+JSON.stringify(names.join("|"))+": "+value);
    }
    if (remaining.size) return;
    const code="const "+name+": ("+params[0]+") => bool = cases("+owner+", {\n"+entries.join(",\n")+"\n});";
    if (similarity(tokens.slice(startFn,parsed.end).join(" "),code)<.6) return;
    imports.add("cases");
    pos=parsed.end;
    return "export "+code;
  }

  let entry=false;
  function parameterizedFunction(name:string,bodyStart:number){
    if(!nested.length&&name==="main"&&resolveUse.binaryRoot!==false)
      throw SyntaxError("執行檔需要唯一的無參數 main()");
    const scope=itemGenerics(false);
    const mutables=new Set<string>();
    const params=parameters(false,undefined,mutables,true);
    const typed=take("->"),unit=typed&&peek()==="("&&tokens[pos+1]===")";
    if(unit)pos+=2;
    const result=typed&&!unit?type("result"):"void";
    const generics=scope.render();
    if(pos!==bodyStart)throw SyntaxError("無法確認泛型函式的簽名 "+name);
    const head="export function "+scalarName(name)+generics+"("+params.join(", ")+")";
    const end=groupEnd(tokens,pos),body=tokens.slice(pos+1,end-1);
    const code=parameterBlock(body,params,result,{
      records:recordInstances,constructors:positionalRecords,tuples:tupleFields,payloads:payloadInstances,mutables,
      annotation(start){
        pos=bodyStart+1+start;
        const value=type();
        return {type:value,end:pos-bodyStart-1};
      },
    });
    scope.close();
    pos=end;
    return head+(result==="void"?"":": "+result)+" "+code;
  }
  function functionItem(): string {
    const startFn=pos-1,dispatch=enumDispatch(tokens,startFn);
    const name = identifierToken(peek()) ? identifierName(tokens[pos++]).normalize("NFC") : ident();
    if (tokens.slice(pos+2,pos+5).join(" ")===": & mut" && tokens[pos+9]==="Option") return enumSlot(name);
    if (tokens.slice(pos+2,pos+7).join(" ")===": Vec < String >") return vectorParser(name);
    const header=functionHeader(tokens,startFn);
    if(header&&tokens[header.body]==="{"&&tokens.slice(pos+2,pos+5).join("")===":&str"){
      const end=groupEnd(tokens,header.body);
      const code=lexerFunction(tokens.slice(startFn,end),imports);
      if(code){pos=end;return code;}
    }
    if(header&&(peek()==="<"||header.params.some(row=>row.includes("&")&&row.includes("mut"))||
        positionalRecords.size&&tokens.slice(pos,groupEnd(tokens,header.body)).some(t=>positionalRecords.has(t))))
      return parameterizedFunction(name,header.body);
    const mutable=new Set<string>();
    const signature=signatures.get(name);
    const priorImports=signature && new Set(imports);
    const params = parameters(false,undefined,mutable,true);
    const trailing=tokens[pos-2]==="," ? "," : "";
    const typed=take("->");
    const unit=!typed || (peek()==="(" && tokens[pos+1]===")");
    if(typed && unit)pos+=2;
    if(unit && !nested.length && name==="main" && resolveUse.binaryRoot!==false){
      if(entry || params.length)throw new SyntaxError("執行檔需要唯一的無參數 main()");
      entry=true;
    }
    if (peek()==="String" && tokens[pos+1]==="{" && tokens[pos+2]==="format" &&
        !bindings.has("String") && !bindings.has("format") &&
        resolveUse.standardPrelude?.(nested,["String","format"],privateGlobs)) {
      sequence("String","{","format","!","(");
      const literal=stringLiteral();
      let text:string;
      try { text=JSON.parse(literal); }
      catch { throw new SyntaxError("不支援的格式字串跳脫"); }
      take(",");
      sequence(")","}");
      const escape=(s:string)=>JSON.stringify(s).slice(1,-1).replace(/[`$]/g,"\\$&");
      let value="",start=0;
      for (const part of text.matchAll(/\{\{|\}\}|\{(\w+)\}|[{}]/g)) {
        value+=escape(text.slice(start,part.index));
        const arg=part[1];
        if (arg) {
          const ty=paramsByName.get(arg);
          if (!ty || !isSymbol(ty) || tsName(arg)!==arg) throw new SyntaxError("無法確認格式化參數 "+arg);
          directives.symbols ??= new Map();
          value+="${"+arg+"}";
        } else if (part[0].length===2) value+=part[0][0];
        else throw new SyntaxError("不支援的格式化欄位");
        start=part.index+part[0].length;
      }
      return "export function "+name+"("+params.join(", ")+"): string {\n    return `"+value+escape(text.slice(start))+"`;\n}";
    }
    const result = unit ? "()" : peek()==="String" && !bindings.has("String") &&
      resolveUse.standardPrelude?.(nested,["String"],privateGlobs) && take("String") ? "string" : type();
    const args = params.length ? "\n    " + params.join(",\n    ") + trailing + "\n" : "";
    if (dispatch) {
      const {macro}=dispatch;
      const binding=(id:string)=>uses.find(u=>!u.vis && !u.glob && u.local===id);
      if (nested.length || !binding(macro) || bindings.has("Reflect") || result!==dispatch.result)
        throw new SyntaxError("無法確認列舉轉換 "+name);
      const {helper,code}=renderDispatch(dispatch,type=>{
        const source=binding(type);
        if (!source) throw new SyntaxError("缺少列舉來源 "+type);
        return resolveUse.dispatchVariants?.(source,dispatch.params.some(p=>p.type===type));
      });
      if (bindings.has(helper)) throw new SyntaxError("列舉轉換名稱衝突 "+helper);
      imports.add(helper);
      (directives.bugCalls ??= new Set()).add(macro);
      pos=dispatch.end;
      return code;
    }
    const lookup=importedCases(startFn,name,params,result);
    if (lookup) return lookup;
    const simple=signature && scalarBlock(tokens,pos,{source,signatures,params:paramsByName,mutable,result,
      sharedRuntime:!!resolveUse.compatPath && !Bun.isStandaloneExecutable,
      environment:()=>{
        if(nested.length||bindings.has("std")||bindings.has("env")||typeGlobs.length)return false;
        if(resolveUse.binaryRoot===undefined)return true;
        return resolveUse.recordIndex?.().scope.find(["std","env","var"])?.external==="std::env::var";
      },
      standard:id=>!bindings.has(id) && (resolveUse.binaryRoot===undefined ? !typeGlobs.length :
        !!resolveUse.standardPrelude?.(nested,[id],typeGlobs))});
    if(simple && signature && priorImports){
      pos=simple.end;
      for(const helper of simple.helpers)prelude.add(helper);
      for(const ty of simple.runtime){
        imports.delete("type "+ty);
        imports.add(ty);
        prelude.delete("type "+ty+" = number;");
      }
      // Primitive-only functions need no runtime compatibility module.
      // Preserve imports that another item in this module already used.
      const types=new Set([...simple.aliases,...signature.params,result]);
      for(const ty of types){
        if(ty==="()" || simple.runtime.has(ty) || priorImports.has("type "+ty) || priorImports.has(ty))continue;
        if(bindings.has(ty))throw new SyntaxError("純量型別名稱被遮蔽 "+ty);
        imports.delete("type "+ty);
        if(ty==="str")imports.delete(ty);
        const native=ty==="bool"?"boolean":ty==="char" || ty==="str"?"string":"number";
        prelude.add("type "+ty+" = "+native+";");
      }
      return "export function "+scalarName(name)+"("+params.join(", ")+")"+(unit?"":": "+result)+" "+(virtuals?.calls.get(name)?.ts()??simple.code);
    }
    if(unit)throw new SyntaxError("尚未支援的無回傳值函式內容 "+name);
    const body=block("",result);
    // A constant projection has no eager initializer. Keep a hoisted
    // declaration when a call could run before this definition.
    const projection=/^\{\s*return ([\w$.]+)\.(\w+);\s*\}$/.exec(body);
    const index=!args && projection && projection[1]===result && !result.includes(".") ? indexMembers(result) : undefined;
    if (!args && projection && projection[1]===result &&
        (result.includes(".") ? unitVariants(result)?.includes(projection[2]) :
          index && (["MAX","ZERO"].includes(projection[2]) || index.has(projection[2]))) && !tokens.includes("const") &&
        !tokens.includes("static") && !tokens.slice(0,pos-1).some((t,i)=>t===name && tokens[i-1]!=="fn"))
      return "export const "+name+" = (): "+result+" => "+result+"."+projection[2]+";";
    return `export function ${name}(${args}): ${result} ${body}`;
  }

  // TS this parameters are erased and do not change method call arity.
  type TraitMethod={params:string[];result:string;mutable:boolean};
  const localTraits=new Map<string,{basis:string;methods:Map<string,TraitMethod>}>();
  const views=new Map<string,string>();
  const predicates=new Map<string,Map<string,string>>();
  // Keep local trait bounds for empty blanket impls and trait aliases.
  // The default bodies live on the derived class, so the impl only needs
  // to expose the exact constraints that make those methods available.
  type TraitBounds={basis:string;region:string;parents:Map<string,boolean>;bounds:string[];index:number;alias?:string};
  const traitBounds=new Map<string,TraitBounds>();
  function blanketImpl() {
    const start=pos;
    sequence("<","'");
    const region=ident();
    expect(",");
    const param=ident();
    expect(">");
    const trait=ident(),info=traitBounds.get(trait);
    const alias=trait+"Bounds";
    if (!info || info.alias || info.parents.size<2 || bindings.has(alias) || tokens.includes(alias) || bindings.has(param) ||
        tsName(param)!==param || ["Self","Types",alias].includes(param))
      throw new SyntaxError("無法確認泛型實作 "+trait);
    sequence("<","'",region,">","for",param,"where","Self",":");
    const remaining=new Map(info.parents);
    do {
      const name=ident();
      if (!remaining.has(name)) throw new SyntaxError("未知或重複的父 trait "+name);
      if (remaining.get(name)) sequence("<","'",region,">");
      remaining.delete(name);
    } while (take("+"));
    take(",");
    sequence("{","}");
    if (remaining.size) throw new SyntaxError("缺少父 trait "+[...remaining.keys()].join(", "));
    for (let j=start;j<pos;j++) erasedPositions.add(j);
    info.alias=alias;
    const base=info.parents.keys().next().value!;
    const parents=[base+"<Self>",...info.bounds.slice(1)].map(t=>t.replace(/\bSelf\b/g,param));
    const bound=alias+"<$"+info.region+", Self>";
    const header="export abstract class "+trait+"<$"+info.region+", Self extends ";
    const before=header+info.bounds.join(" & ")+">";
    if (!items[info.index].includes(before)) throw new SyntaxError("無法確認預設方法來源 "+trait);
    items[info.index]=items[info.index].replace(before,header+"Types & "+bound+">");
    return "export type "+alias+"<$"+info.region+", "+param+" extends Types> = "+parents.join(" & ")+";";
  }
  function traitAlias(name:string,region:string) {
    if (resolveUse.compositeAlias && uses.some(u=>u.local===tokens[pos])) {
      const end=tokens.indexOf(";",pos);
      if (end<0 || bindings.has(name) || boundAliases.has(name) || privateGlobs.length || nested.length)
        throw new SyntaxError("無法確認匯入的 trait 約束 "+name);
      const alias=resolveUse.compositeAlias(name,region,tokens.slice(pos,end),uses);
      while (pos<end) erasedPositions.add(pos++);
      expect(";");
      boundAliases.add(name);
      for (const id of alias.consumed) boundImports.add(id);
      const lines=[alias.namespace,...prelude,...alias.imports];
      prelude.clear();
      for (const line of lines) prelude.add(line);
      return alias.code;
    }
    const members:string[]=[];
    let shared:string|undefined,alias:string|undefined;
    do {
      const id=ident(),info=traitBounds.get(id);
      sequence("<","'",region,">");
      if (!info || (shared && shared!==info.basis) || (info.parents.size>1 && !info.alias) ||
          (alias && info.alias) || members.includes(id)) throw new SyntaxError("無法確認 trait 別名成員 "+id);
      shared=info.basis;
      alias ??= info.alias;
      members.push(id);
    } while (take("+"));
    expect(";");
    return traitIntersection(name,region,members,alias);
  }
  const boundImports=new Set<string>();
  const boxedInputs=new Set<string>();
  let contextImports=false,contextDefaults=false;
  const boundAliases=new Set<string>();
  type StandardBound=NonNullable<ReturnType<NonNullable<ResolveUse["standardBound"]>>>;
  const boundLines=new Map<string,string>();
  function standardBounds(name:string,first?:StandardBound,allowStatic=false,auto=false) {
    const parts:string[]=[];
    do {
      if (allowStatic && parts.length && take("'")) { expect("static"); break; }
      erasedPositions.add(pos);
      const path=[ident()];
      while (take("::")) path.push(ident());
      const [root,member]=path;
      const match=uses.filter(u=>u.local===root && !u.glob);
      const binding=match[0];
      if (match.length>1 || binding?.vis || (!binding && bindings.has(root)) || name===root ||
          path.some(id=>tsName(id)!==id) ||
          (!binding && !resolveUse.standardPrelude?.(nested,[root],privateGlobs)))
        throw new SyntaxError("無法確認 trait 約束 "+path.join("::"));
      const ref=first ?? resolveUse.standardBound?.(path,binding,auto ? "auto" : undefined,uses);
      first=undefined;
      if (!ref) throw new SyntaxError("無法確認 trait 約束 "+path.join("::"));
      if (ref.marker) directives.markerBounds=true;
      if (binding) boundImports.add(root);
      const imported=member ? "* as "+root : "{ "+ref.name+(root===ref.name ? "" : " as "+root)+" }";
      const line="import "+imported+" from "+JSON.stringify(ref.spec)+";";
      boundLines.set(path.join("."),line);
      if (!prelude.has(line)) prelude.add(line.replace("import ","import type "));
      parts.push(path.join("."));
    } while (take("+"));
    return parts;
  }
  function standardAlias(name:string) {
    if (bindings.has(name) || boundAliases.has(name)) throw new SyntaxError("trait 別名衝突 "+name);
    const bounds=standardBounds(name).join(" & ");
    expect(";");
    boundAliases.add(name);
    return "export type "+name+" = "+bounds+";";
  }
  // Keep record pairs named so AOT retains both object shapes after destructuring.
  function recordTuple(result:string) {
    const names=/^readonly \[(\w+), (\w+)\]$/.exec(result)?.slice(1);
    if (!names || !resolveUse.recordFactory || !resolveUse.factoryModule || bindings.has("Default") ||
        bindings.has("Pair") || bindings.has("Set") || paramsByName.has("Set") || privateGlobs.length)
      throw new SyntaxError("無法確認預設結構 "+result);
    const lines=["        return {"];
    expect("(");
    for (const [index,name] of names.entries()) {
      const key=index===0 ? "first" : "second";
      const derived=peek()==="Default";
      const matches=uses.filter(u=>!u.glob && !u.vis && u.local===name);
      const record=matches.length===1 && resolveUse.recordFactory(matches[0],derived);
      if (!record || paramsByName.has(name) || name==="Set" || name==="Pair" || (factories.has(name) && factories.get(name)!==record.source))
        throw new SyntaxError("無法確認結構初始值 "+name);
      needsPair=true;
      factories.set(name,record.source);
      boundImports.add(name);
      if (derived) {
        sequence("Default","::","default","(",")");
        lines.push("            "+key+": "+name+".default(),");
      } else {
        erasedPositions.add(pos);
        sequence(name,"{");
        const fields=new Map(record.fields);
        lines.push("            "+key+": "+name+"({");
        for (;;) {
          lines.push(...comments("                "));
          if (take("}")) break;
          const key=ident(),field=fields.get(key);
          if (!field) throw new SyntaxError("未知或重複的初始欄位 "+key);
          fields.delete(key);
          expect(":");
          let value=field.type==="boolean" ? "false" : field.value;
          if (field.type==="boolean" && ["true","false"].includes(peek())) value=tokens[pos++];
          else sequence("Default","::","default","(",")");
          lines.push("                "+key+": "+value+",");
          if (!take(",")) { expect("}"); break; }
        }
        if (fields.size) throw new SyntaxError("缺少初始欄位 "+[...fields.keys()].join(", "));
        lines.push("            }),");
      }
      if (index===0) expect(",");
    }
    take(",");
    sequence(")","}");
    return {lines:[...lines,"        };"],type:"Pair<"+names.join(", ")+">"};
  }
  function standardMethods(name:string,first?:StandardBound) {
    if (first) expect(":");
    const bounds=first ? standardBounds(name,first,true) : [];
    // A lifetime bound alone does not imply a static method. Inspect only
    // top-level method headers, never a nested function in a default body.
    let dispatch=false;
    for (let i=pos+1;tokens[i] && tokens[i]!=="}";i++) {
      if (tokens[i]==="fn") {
        // Accepted method generics are lifetimes only, so the first
        // parenthesis always opens the parameter list.
        const start=tokens.indexOf("(",i+2);
        if (start>=0 && !["self","&"].includes(tokens[start+1])) dispatch=true;
      }
      if (["(","[","{"].includes(tokens[i])) i=groupEnd(tokens,i)-1;
    }
    expect("{");
    const fields=new Set<string>(),methods=new Set<string>(),lines:string[]=[];
    const required:number[]=[];
    let defaults=false;
    const regions=[...regionsInScope].map(id=>"$"+id);
    const self={used:false,slots:new Set<string>(),dispatch,plain:!first,associatedFn:false};
    const statics:string[]=[];
    const signatures=new Map<string,string>();
    standardSelf=self;
    for (;;) {
      const docs=comments("    ");
      if (take("}")) { lines.push(...docs); break; }
      if (take("type")) {
        lines.push(...docs);
        const id=ident();
        if (fields.has(id) || methods.has(id)) throw new SyntaxError("重複的 trait 成員 "+id);
        fields.add(id);
        let constraint="unknown";
        if (take(":")) {
          if (dispatch && tokens[pos+1]===";" && !bindings.has(peek()) &&
              tokens.some((t,i)=>t==="trait" && tokens[i+1]===peek() && tokens[i+2]===":" && tokens[i-1]==="pub")) {
            constraint=ident();
            localBounds.add(constraint);
          } else constraint=standardBounds(name).join(" & ");
        }
        if (dispatch) required.push(lines.length);
        expect(";");
        lines.push("    "+id+": "+constraint+";");
        continue;
      }
      expect("fn");
      const id=ident();
      if (methods.has(id) || fields.has(id)) throw new SyntaxError("重複的 trait 成員 "+id);
      methods.add(id);
      inSignature=true;
      const lifetimes:string[]=[];
      if (take("<")) {
        do {
          expect("'");
          const region=ident();
          if (region==="static" || region==="_" || regionsInScope.has(region)) throw new SyntaxError("無效的生命週期 "+region);
          regionsInScope.add(region);
          lifetimes.push(region);
        } while (take(",") && peek()!==">");
        expect(">");
      }
      const shared=!lifetimes.length && tokens.slice(pos,pos+4).join(" ")==="( & self )";
      const receiver=tokens[pos+1]==="&" || tokens[pos+1]==="self";
      self.associatedFn=dispatch && !receiver;
      const params=parameters(!dispatch || receiver);
      let result="void",boxed=false;
      if (take("->")) {
        boxed=peek()==="Box" && !bindings.has("Box") && tokens[pos+2]==="dyn";
        result=type("result");
      }
      inSignature=false;
      if (self.used) {
        params.unshift("this: Self");
        if (!regions.includes("Self")) regions.push("Self");
        self.used=false;
      }
      for (const region of lifetimes) regionsInScope.delete(region);
      const generic=lifetimes.length ? "<"+lifetimes.map(r=>"$"+r).join(", ")+">" : "";
      const signature=id+generic+"("+params.join(", ")+"): "+result;
      if (shared && !params.length) signatures.set(id,result);
      // Associated functions belong to the constructor side. TS has no
      // abstract static members, so check that side with a second interface.
      if (self.associatedFn) {
        statics.push(...docs,"    "+signature+";");
        if (take(";")) continue;
        if (/\bSelf\b/.test(signature) || ["name","length","prototype"].includes(id))
          throw new SyntaxError("不支援的靜態預設方法 "+id);
      } else lines.push(...docs);
      const prefix=self.associatedFn ? "    static " : "    ";
      if (take("{")) {
        if (!first && !boxed && /^Box<\w+>$/.test(result) && peek()==="Box") {
          sequence("Box","::","new","(");
          const path=segments();
          sequence(")","}");
          const alias=result.slice(4,-1),matches=uses.filter(u=>!u.glob && !u.vis && u.local===alias);
          const root=path[0];
          if (matches.length!==1 || path.length<2 || bindings.has("Box") || paramsByName.has("Box") || bindings.has(root) ||
              paramsByName.has(root) || path.some(part=>!/^\w+$/.test(part) || part==="__proto__") ||
              tsName(root)!==root || factories.has(root))
            throw new SyntaxError("無法確認裝箱建構式 "+path.join("::"));
          let branch=units;
          for (const part of path.slice(0,-1)) {
            const child=branch.get(part) ?? new Map<string,UnitTree|string>();
            if (typeof child==="string") throw new SyntaxError("裝箱路徑衝突 "+part);
            branch.set(part,child);
            branch=child;
          }
          const leaf=path.at(-1)!,key=branch.get(leaf) ?? "$unit"+unitImports.size;
          if (typeof key!=="string") throw new SyntaxError("裝箱路徑衝突 "+leaf);
          const source=resolveUse.boxedUnit?.(path,matches[0],key);
          if (!source || (unitImports.has(key) && unitImports.get(key)!==source))
            throw new SyntaxError("無法確認裝箱建構式 "+path.join("::"));
          unitImports.set(key,source);
          branch.set(leaf,key);
          imports.delete("type Box");
          imports.add("Box");
          lines.push(prefix+signature+" {","        return Box.new(new "+path.join(".")+"());","    }");
          defaults=true;
          continue;
        }
        if (!first && peek()==="(") {
          const pair=recordTuple(result);
          lines.push(prefix+signature.slice(0,-result.length)+pair.type+" {",...pair.lines,"    }");
          defaults=true;
          continue;
        }
        if (!first && peek()==="vec" && /^Vec<\w+>$/.test(result)) {
          const owner=result.slice(4,-1),binding=uses.find(u=>!u.glob && !u.vis && u.local===owner);
          const variants=binding && resolveUse.unitVariants?.(owner,nested,binding);
          if (!variants || paramsByName.has(owner) || bindings.has("vec") ||
              !resolveUse.standardPrelude?.(nested,["vec"],privateGlobs)) throw new SyntaxError("無法確認列舉向量 "+owner);
          sequence("vec","!","[");
          lines.push(prefix+signature+" {","        return [");
          while (!take("]")) {
            sequence(owner,"::");
            const member=ident();
            if (!variants.includes(member) || tsName(member)!==member) throw new SyntaxError("無效的列舉變體 "+member);
            lines.push("            "+owner+"."+member+",");
            if (!take(",")) { expect("]"); break; }
          }
          expect("}");
          lines.push("        ];","    }");
          defaults=true;
          continue;
        }
        if (!first && result==="void" && take("}")) {
          lines.push(prefix+signature+" {}");
          defaults=true;
          continue;
        }
        if ((dispatch || !first) && (boxed || result==="bool")) {
          if (boxed) sequence("Box","::","new","(","(",")",")");
          else if (!["true","false"].includes(peek())) throw new SyntaxError("預期布林常值");
          const value=boxed ? "null" : tokens[pos++];
          expect("}");
          defaults=true;
          lines.push(prefix+signature+" {","        return "+value+";","    }");
          continue;
        }
        const owner=ident();
        expect("::");
        const member=ident();
        if (owner!==result || paramsByName.has(owner) || !variants.get(owner)?.includes(member) ||
            recordVariants.has(owner+"."+member) || layouts.get(owner)==="tuple")
          throw new SyntaxError("無法確認預設方法列舉變體 "+owner+"::"+member);
        expect("}");
        defaults=true;
        lines.push(prefix+signature+" {","        return "+owner+"."+member+";","    }");
      } else {
        expect(";");
        required.push(lines.length);
        lines.push("    "+signature+";");
      }
    }
    standardSelf=undefined;
    for (const slot of self.slots) if (!fields.has(slot)) throw new SyntaxError("未知的關聯型別 "+slot);
    const params=regions.length ? "<"+regions.join(", ")+">" : "";
    if (!defaults && !fields.size && !regions.length && methods.size===signatures.size) simpleTraits.set(name,signatures);
    // A type-only namespace follows ordinary Rust trait reexports. No
    // extra runtime export is needed for the constructor-side contract.
    function withStatics(output:string[]) {
      if (statics.length) {
        if (methods.has("Static") || name==="Static" || name==="Self" || regions.includes("Self"))
          throw new SyntaxError("關聯函式型別衝突 "+name);
        const args=[...regions,"Self extends "+name+params].join(", ");
        output.push("","export namespace "+name+" {","    export interface Static<"+args+"> {",
          ...statics.map(line=>"    "+line),"    }","}");
      }
      return output.join("\n");
    }
    if (!first) {
      if (!defaults || fields.size || dispatch || methods.has("constructor")) throw new SyntaxError("未支援的預設方法 "+name);
      for (const i of required) lines[i]="    abstract "+lines[i].trimStart();
      return ["export abstract class "+name+params+" {",...lines,"}"].join("\n");
    }
    if (defaults) {
      if ((!dispatch && fields.size) || bounds.length!==1 || !first.asBase || methods.has("constructor"))
        throw new SyntaxError("未支援的預設方法父約束 "+name);
      first.asBase();
      const line=boundLines.get(bounds[0])!;
      prelude.delete(line.replace("import ","import type "));
      prelude.add(line);
      for (const i of required) lines[i]="    abstract "+lines[i].trimStart();
      return withStatics(["export abstract class "+name+params+" extends "+bounds[0]+" {",...lines,"}"]);
    }
    if (!lines.length) return withStatics(["export type "+name+params+" = "+bounds.join(" & ")+";"]);
    const head=self.slots.size || dispatch ? "interface "+name+params+" extends "+bounds.join(", ") :
      "type "+name+params+" = "+bounds.join(" & ")+" &";
    return withStatics(["export "+head+" {",...lines,"}"]);
  }
  // Only tuple projections preserve the audited source and destination
  // element types without translating an arbitrary Rust closure.
  function iteratorMap(arg:string,params:string[],expected:string) {
    const actual=params.find(p=>p.startsWith(arg+": "))?.slice(arg.length+2);
    const from=actual && iteratorTuples.get(actual),to=iteratorTuples.get(expected);
    if (!from || !to) throw new SyntaxError("無法確認迭代器投影 "+arg);
    sequence("map","(","|","(");
    const names:string[]=[];
    while (!take(")")) {
      const id=ident();
      if (id!=="_" && (names.includes(id) || id==="this" || tsName(id)!==id)) throw new SyntaxError("無效的迭代器綁定 "+id);
      names.push(id);
      if (!take(",")) { expect(")"); break; }
    }
    sequence("|","(");
    const fields:string[]=[];
    while (!take(")")) {
      const id=ident(),index=names.indexOf(id);
      if (id==="_" || index<0 || from[index]!==to[fields.length]) throw new SyntaxError("迭代器投影型別不符 "+id);
      fields.push(id);
      if (!take(",")) { expect(")"); break; }
    }
    expect(")");
    if (names.length!==from.length || fields.length!==to.length) throw new SyntaxError("迭代器投影欄位數不符");
    while (names.at(-1)==="_") names.pop();
    const pattern=names.map(id=>id==="_" ? "" : id).join(", ");
    return tsName(arg)+".map((["+pattern+"]) => ["+fields.join(", ")+"] as const)";
  }

  function methodTrait():string {
    const parentUses:Use[]=[];
    const name=ident();
    let generics=regionParameters(true);
    const selfArgs=[...[...regionsInScope].map(id=>"$"+id),"Self"];
    if (!nested.length && selfArgs.length===1 && peek()==="{" && resolveUse.recordFactory) {
      // Dispatch on the shape of a method body, independent of trait or file name.
      const end=groupEnd(tokens,pos);
      for (let i=pos+1;i<end-1;i++) if (tokens[i]==="{") {
        if (tokens.slice(i+1,i+8).join(" ")==="( Default :: default ( ) ," ||
            tokens.slice(i+1,i+5).join(" ")==="Box :: new (") return standardMethods(name);
        i=groupEnd(tokens,i)-1;
      }
    }
    if (!nested.length && selfArgs.length===1 && peek()==="{" && tokens[pos+1]==="type" && resolveUse.associatedBound) {
      const end=groupEnd(tokens,pos);
      const body=tokens.slice(pos+1,end-1).filter(t=>!t.startsWith("//"));
      if (!body.includes("fn")) {
        const code=associatedTypes(name,body,new Set(),bound=>{
          const matches=uses.filter(u=>!u.glob && u.local===bound);
          const binding=matches[0];
          if (matches.length>1 || binding?.vis || (!binding && (bindings.has(bound) || privateGlobs.length)) ||
              !resolveUse.associatedBound!(bound,binding)) throw new SyntaxError("無法確認關聯型別約束 "+bound);
          if (binding) boundImports.add(bound);
        });
        while (pos<end) erasedPositions.add(pos++);
        return code;
      }
    }
    if (!nested.length && selfArgs.length===1 && take("=")) return standardAlias(name);
    if (selfArgs.length===2 && take("=")) return traitAlias(name,selfArgs[0].slice(1));
    if (peek()===":" && !nested.length && regionsInScope.size<=1 && resolveUse.standardBound) {
      const root=tokens[pos+1],binding=uses.find(u=>!u.glob && u.local===root);
      const path=[root];
      for (let i=pos+2;tokens[i]==="::";i+=2) path.push(tokens[i+1]);
      if (!localTraits.has(root) && !binding?.vis && (binding || !bindings.has(root))) {
        const first=resolveUse.standardBound(path,binding,undefined,uses);
        if (first) return standardMethods(name,first);
      }
    }
    const parents=new Map<string,boolean>();
    const bounds=["Types"];
    let base="",basis="";
    let inherited:Map<string,TraitMethod>|undefined;
    let context:ReturnType<NonNullable<ResolveUse["contextTrait"]>>|undefined;
    if (peek()===":" && regionsInScope.size>1 && resolveUse.contextTrait && !nested.length) {
      const brace=tokens.indexOf("{",pos),end=tokens.indexOf(";",brace);
      if (brace<0 || end<0 || bindings.has("Types") || bindings.has("Context") || privateGlobs.length)
        throw new SyntaxError("無法確認關聯型別宣告 "+name);
      context=resolveUse.contextTrait(tokens.slice(pos+1,end+1).filter(t=>!t.startsWith("//")),[...regionsInScope],uses);
      while (pos<=end) erasedPositions.add(pos++);
      for (const id of context.consumed) boundImports.add(id);
      for (const line of context.imports) prelude.add(line);
      contextImports=true;
      associated=new Set();
      const {slot,region}=context;
      generics="<"+selfArgs.join(", ")+" extends Types & { "+slot+": Context<$"+region+', Self, Self["'+slot+'"]> }>';
    } else if (take(":")) {
      erasedPositions.add(pos);
      base=ident();
      const local=localTraits.get(base);
      inherited=local?.methods;
      basis=local?.basis ?? base;
      bindAssociated(basis);
      parents.set(base,false);
      while (local && take("+")) {
        erasedPositions.add(pos);
        const id=ident();
        const binding=uses.find(u=>!u.vis && !u.glob && u.local===id);
        const source=uses.find(u=>!u.vis && !u.glob && u.local===basis);
        const kind=binding && source && !nested.length && resolveUse.supertrait?.(binding,source);
        if (!binding || !kind || parents.has(id)) throw new SyntaxError("無法確認父 trait "+id);
        parentUses.push(binding);
        (directives.supertraits ??= new Map()).set(id,kind);
        inSignature=true;
        const {args,lifetimes,regions}=typeArguments(id);
        if (args.length || regions.some(region=>!regionsInScope.has(region)))
          throw new SyntaxError("無法確認父 trait 生命週期 "+id);
        parents.set(id,lifetimes===1);
        const counts=lifetimeUses.get(id) ?? new Set<number>();
        counts.add(lifetimes);
        lifetimeUses.set(id,counts);
        const arities=typeUses.get(id) ?? new Set<number>();
        arities.add(0);
        typeUses.set(id,arities);
        bounds.push(kind==="translated" || regions.length ? withRegions(id,regions,kind==="translated" ? ["Self"] : [],true) : id);
        inSignature=false;
      }
      generics="<"+selfArgs.join(", ")+" extends "+bounds.join(" & ")+">";
    }
    if (!context) expect("{");
    const lines=[associated ? "export type "+name+generics+" = {" : "export interface "+name+generics+" {"];
    if (context) {
      const {slot,region,alias,fields,parts}=context;
      lines[0]="export type "+name+generics+" = "+parts.join("\n    & ")+"\n    & {";
      lines.push("    "+slot+": "+alias+"<$"+region+', Self["'+slot+'"]> & {',
        ...[...fields].map(field=>'        '+field+': Self["'+field+'"];'),"    };");
    }
    const methods=new Map<string,TraitMethod>();
    const required:number[]=[];
    const targets=new Map<string,{mutable:boolean;move?:{start:number;index:number;regions:Set<string>}}>();
    const abstractResults=new Map<string,{line:number;view?:string}>();
    const baseRegions=new Set<string>();
    const receivers=new Map<string,boolean>(),dereferenced=new Set<string>();
    const pending:{callee:string;mutable:boolean;args:string[];result:string}[]=[];
    // Distinguish direct calls from autoderef even when the trait declares
    // the method later. Check the full signature once the body is parsed.
    const contextMethods=new Set<string>();
    const forwarding=new Map<string,{callee:string;line:number}>();
    const directResults=new Map<string,string>();
    if (context) for (let i=pos;i<tokens.length && tokens[i]!=="}";i++) {
      if (["(","{","["].includes(tokens[i])) { i=groupEnd(tokens,i)-1; continue; }
      if (tokens[i]!=="fn" || tokens[i+2]!=="(") continue;
      const end=groupEnd(tokens,i+2);
      if (tokens.slice(end,end+3).join(" ")==="-> Self ::" && [";","{"].includes(tokens[end+4]))
        directResults.set(tokens[i+1],'Self["'+tokens[end+3]+'"]');
      else if ([";","{"].includes(tokens[end])) directResults.set(tokens[i+1],"void");
    }
    const defaults:string[]=[];
    const parentMethods=new Map<string,string>();
    const contextViews=new Map<string,string>();
    let extended:ContextDefaults|undefined;
    const records=new ContextReferences();
    const helpers=new Set<string>();
    const moved=new Set<number>();
    const delegates:{callee:string;args:string[];projection?:{slot:number;size:number;result:string;params:string[]}}[]=[];
    let hasDefault=false;
    while (true) {
      const start=lines.length;
      lines.push(...comments("    "));
      if (take("}")) break;
      expect("fn");
      const method=ident();
      if (methods.has(method) || parentMethods.has(method) || inherited?.has(method)) throw new SyntaxError("重複的 trait 方法 "+method);
      let generic="";
      if (associated && take("<")) {
        const fixed=context && take("const");
        generic=ident();
        if (bindings.has(generic) || typeParams.has(generic) || generic==="Self") throw new SyntaxError("方法型別名稱衝突 "+generic);
        if (fixed) {
          sequence(":","usize");
          if (["usize","mut","Fixed","Pair","_"].some(id=>bindings.has(id) || id===generic) || tsName(generic)!==generic)
            throw new SyntaxError("陣列型別名稱衝突 "+generic);
          constLength={name:generic,used:false,imports:helpers};
          helpers.add("usize");
        } else typeParams.add(generic);
        expect(">");
      }
      const docs=new Map<number,string[]>();
      inSignature=true;
      const receiver=!context || tokens[pos+1]==="&";
      const mutable=receiver && tokens[pos+2]==="mut";
      const mutables=new Set<string>(),usedRegions=new Set<string>();
      signatureRegions=usedRegions;
      const params=parameters(receiver,docs,mutables);
      const result=take("->") ? type("result") : "void";
      inSignature=false;
      signatureRegions=undefined;
      if (constLength) {
        if (!constLength.used) throw new SyntaxError("未使用的陣列長度 "+constLength.name);
        generic="const "+constLength.name+" extends usize";
        constLength=undefined;
      } else if (generic) typeParams.delete(generic);
      methods.set(method,{params,result,mutable});
      if (context && receiver && !generic) receivers.set(method,mutable);
      const captures=new Map<string,string>();
      const signature=(self:string)=>{
        const rendered=context ? params.map(p=>p.replace(/^\w+/,tsName)+(captures.get(p.split(":")[0]) ?? "")) : params;
        const args=receiver ? [self,...rendered] : rendered;
        const head=method+(generic ? "<"+generic+">" : "");
        if (!docs.size) return head+"("+args.join(", ")+"): "+result;
        const lines=args.flatMap((arg,i)=>[...(docs.get(receiver ? i-1 : i) ?? []),"        "+arg+","]);
        lines.push(...(docs.get(params.length) ?? []));
        return head+"(\n"+lines.join("\n")+"\n    ): "+result;
      };
      // The enclosing trait supplies the CodegenCx constraint.
      const canMove=context && receiver && method!=="constructor" &&
        !signature("").includes('Self["'+context.slot+'"]');
      if (context && take("{")) {
        const bodyStart=pos;
        const bodyComments=comments("        ");
        const blockImports=peek()==="use";
        if ((peek()==="let" || peek()==="assert" || blockImports) && canMove && !generic && !docs.size && !bindings.has("Base")) {
          contextMethods.add(method);
          let local=new Map(params.map(p=>[p.slice(0,p.indexOf(": ")),p.slice(p.indexOf(": ")+2)]));
          const ctx=context;
          const body=[...bodyComments];
          if (blockImports) {
            pos=bodyStart;
            body.push(...enterBlock("        "));
            comments("        ");
            while (peek()==="use") { skipUse(); body.push(...comments("        ")); }
          }
          const namespaces=new Map<string,string>();
          const closures=new Map<string,{parameter:string;result:string;variants:string[]}>();
          function contextAccessor(call:string) {
            const accessor=methods.get(call);
            if (!accessor || accessor.params.length || accessor.result!=='Self["'+ctx.slot+'"]' ||
                receivers.get(call)!==false) throw new SyntaxError("無法確認上下文存取 "+call);
            sequence("(",")",".");
          }
          function value():{code:string;type:string} {
            if (take("self")) {
              expect(".");
              let call=ident(),receiver="this.deref()";
              const implicit=peek()!=="(" || tokens[pos+1]!==")" || tokens[pos+2]!==".";
              if (!implicit) {
                contextAccessor(call);
                receiver="this."+call+"()";
                call=ident();
              }
              const args=argumentsList();
              const direct=implicit && (directResults.get(call) ?? methods.get(call)?.result);
              if (direct && direct!=="void") {
                pending.push({callee:call,mutable,args:args.map(a=>a.type),result:direct});
                return {code:"this."+call+"("+args.map(a=>a.code).join(", ")+")",type:direct};
              }
              if (implicit) dereferenced.add(call);
              return {code:receiver+"."+call+"("+args.map(a=>a.code).join(", ")+")",
                type:ctx.contextCall(call,args.map(a=>a.type),implicit)};
            }
            const id=peek();
            if (take("true") || take("false")) return {code:id,type:"bool"};
            const closure=closures.get(id);
            if (closure) {
              sequence(id,"(");
              const parts=segments(),ref=qualified(parts,false);
              expect(")");
              if (parts.length!==3 || !closure.variants.includes(parts[2]) || ref?.name!==closure.parameter+"."+parts[2])
                throw new SyntaxError("無效的閉包引數 "+parts.join("::"));
              return {code:tsName(id)+"("+ref.name+")",type:closure.result};
            }
            if (!local.has(id) && tokens[pos+1]==="::" && tokens[pos+3]==="as" && tokens[pos+4]==="i8")
              return {code:atom(),type:"i8"};
            if (local.has(id) && tokens[pos+1]==="." && tokens[pos+2]==="contains") {
              sequence(id,".","contains");
              const code=flagContains(id,local.get(id)!,name=>local.has(name));
              if (!code) throw new SyntaxError("無法確認旗標來源 "+id);
              return {code,type:"bool"};
            }
            if (local.has(id) && tokens[pos+1]==="." && tokens[pos+3]==="(") {
              sequence(id,".");
              const method=ident();
              expect("(");
              const arg=ident();
              expect(")");
              const receiver=local.get(id)?.match(/^(\w+)<(Self\["\w+"\])>$/);
              const actual=local.get(arg)?.match(/^(\w+)<(\$\w+)>$/);
              const source=receiver && binding(receiver[1]),argument=actual && binding(actual[1]);
              const ref=source && argument && resolveUse.recordMethod?.(source,method,argument,uses);
              if (!ref || !receiver || !actual || bindings.has(method) || local.has(method) ||
                  [...prelude].some(s=>s.startsWith("import { "+method+" } from ") && !s.endsWith(JSON.stringify(ref.spec)+";")))
                throw new SyntaxError("無法確認結構方法 "+id+"."+method);
              records.declare(method,ref);
              return {code:method+"("+tsName(id)+", "+tsName(arg)+")",type:ref.result+"<"+actual[2]+", "+receiver[2]+">"};
            }
            if (local.has(id)) { pos++; return {code:tsName(id),type:local.get(id)!}; }
            if (id==="u128" && tokens[pos+1]==="::") {
              if (bindings.has(id) || !resolveUse.standardPrelude?.(nested,[id],privateGlobs))
                throw new SyntaxError("無法確認 u128 來源");
              sequence("u128","::","wrapping_sub");
              const args=argumentsList();
              if (args.length!==2 || args.some(a=>a.type!=="u128")) throw new SyntaxError("無效的 wrapping_sub 引數");
              imports.add("u128");
              return {code:"u128.wrapping_sub("+args.map(a=>a.code).join(", ")+")",type:id};
            }
            const source=binding(id);
            if (source && tokens[pos+1]==="::" && resolveUse.unitVariants?.(id,nested,source)?.includes(tokens[pos+2])) {
              pos+=2;
              return {code:tsName(id)+"."+ident(),type:id};
            }
            const code=recordConstant(false);
            if (!code) throw new SyntaxError("無法確認上下文引數 "+id);
            return {code,type:id};
          }
          function argumentsList() {
            expect("(");
            const args=[];
            while (!take(")")) {
              args.push(value());
              if (!take(",")) { expect(")"); break; }
            }
            return args;
          }
          function variable() {
            const id=ident();
            if (id==="_" || bindings.has(id) || local.has(id) || namespaces.has(id) || frames.some(f=>f.some(u=>u.local===id)) || id==="u128" || id==="self")
              throw new SyntaxError("無效的上下文變數 "+id);
            return id;
          }
          function binding(id:string) {
            return uses.find(u=>!u.vis && !u.glob && u.local===id);
          }
          function initLocal(id:string,indent:string) {
            expect("=");
            const init=value();
            expect(";");
            local.set(id,init.type);
            body.push(indent+"let "+tsName(id)+" = "+init.code+";",...comments(indent));
          }
          function standard(names:string[]) {
            if (names.some(id=>bindings.has(id) || local.has(id)) ||
                !resolveUse.standardPrelude?.(nested,names,privateGlobs))
              throw new SyntaxError("無法確認前置匯入 "+names.join(", "));
          }
          function option() {
            const expr=value();
            if (!expr.type.startsWith("Option<")) throw new SyntaxError("條件需要 Option");
            return {code:expr.code,type:expr.type.slice(7,-1)};
          }
          function tupleBranch(names:Map<string,string>) {
            expect("(");
            const first=ident();
            expect(",");
            const second=ident();
            sequence(")","}");
            return [first,second].map(id=>{
              const type=names.get(id) ?? local.get(id);
              if (!type) throw new SyntaxError("無法確認元組欄位 "+id);
              return {type,code:names.has(id) ? "$"+id : tsName(id)};
            });
          }
          while (peek()==="assert" && tokens[pos+1]==="!") {
            standard(["assert"]);
            sequence("assert","!","(");
            const arg=ident(),type=local.get(arg);
            expect(".");
            const member=ident();
            const source=type && binding(type.split("<")[0]);
            if (!source) throw new SyntaxError("無法確認斷言參數 "+arg);
            let test=tsName(arg)+"."+member;
            if (take(".")) {
              const slot=type.match(/^\w+<(Self\["\w+"\])>$/)?.[1];
              if (!slot || !resolveUse.genericField?.(source,member,slot))
                throw new SyntaxError("無法確認 Option 欄位 "+test);
              standard(["Option"]);
              expect("is_none");
              test+=" === null";
            } else {
              if (!resolveUse.borrowedPredicate?.(source,member))
                throw new SyntaxError("無法確認解參照方法 "+test);
              test+="()";
            }
            sequence("(",")",",");
            const message=assertMessage();
            imports.add("assert");
            body.push("        assert("+test+", "+message+");",...comments("        "));
          }
          // The generated $ bindings exist only to carry successful matches
          // to the then branch. The else branch still sees the outer locals.
          function projected(indent:string) {
            if (peek()!=="let" || !resolveUse.recordIndex || blockImports || result!=="void") return;
            if (tokens[pos+1]!=="mut" && (tokens[pos+2]!=="=" || tokens[pos+4]!=="(" ||
                !uses.some(u=>!u.vis && !u.glob && u.local===tokens[pos+3]))) return;
            extended??=new ContextDefaults({record:resolveUse.recordIndex(),context:ctx,resolve:resolveUse,
              uses,name,consumed:boundImports,prelude,imports,views:contextViews,dereferenced,pending,records,taken:k=>bindings.has(k)});
            const start=pos;
            while (pos<tokens.length && peek()!=="}") {
              if (["(","{","["].includes(peek())) pos=groupEnd(tokens,pos);
              else pos++;
            }
            const code=extended.render(method,local,mutable,tokens.slice(start,pos));
            for (let i=start;i<pos;i++) if (extended.views.managed.has(tokens[i])) erasedPositions.add(i);
            body.push(...code.split("\n").map(line=>indent+line));
          }
          projected("        ");
          const temps=new Set<string>();
          while (take("let")) {
            if (take("(")) {
              standard(["Some","Option"]);
              const first=variable();
              expect(",");
              const second=variable();
              if (first===second) throw new SyntaxError("重複的元組欄位 "+first);
              sequence(")","=","if");
              const names=new Map<string,string>(),tests:string[]=[];
              do {
                sequence("let","Some","(");
                const id=ident();
                if (tsName(id)!==id || id==="_" || temps.has(id) || bindings.has(id)) throw new SyntaxError("重複的條件綁定 "+id);
                sequence(")","=");
                const start=pos,expr=option();
                if (tokens.slice(start,pos).some(t=>names.has(t))) throw new SyntaxError("條件依賴先前的綁定");
                names.set(id,expr.type);
                temps.add(id);
                tests.push("($"+id+" = "+expr.code+") !== null");
              } while (take("&&"));
              expect("{");
              const yes=tupleBranch(names);
              sequence("else","{");
              const no=tupleBranch(new Map());
              expect(";");
              if (yes.some((v,i)=>v.type!==no[i].type || v.type!==yes[0].type))
                throw new SyntaxError("元組分支型別不符");
              local.set(first,yes[0].type);
              local.set(second,yes[1].type);
              body.push("        let "+[...names.keys()].map(n=>"$"+n).join(", ")+";",
                "        let ["+tsName(first)+", "+tsName(second)+"] = "+tests.join("\n            && ")+
                "\n            ? ["+yes.map(v=>v.code).join(", ")+"] : ["+no.map(v=>v.code).join(", ")+"];");
              continue;
            }
            if (tokens[pos+1]==="{") {
              erasedPositions.add(pos);
              const record=ident(),source=binding(record),fields:string[]=[];
              expect("{");
              while (!take("}")) {
                const field=variable();
                if (tsName(field)!==field) throw new SyntaxError("無效的解構欄位 "+field);
                fields.push(field);
                if (!take(",")) { expect("}"); break; }
              }
              expect("=");
              const arg=ident();
              expect(";");
              if (!source || local.get(arg)!==record || !resolveUse.integerPattern?.(source,fields))
                throw new SyntaxError("無法確認整數結構解構 "+record);
              for (const field of fields) local.set(field,"u128");
              body.push("        let { "+fields.join(", ")+" } = "+tsName(arg)+";",...comments("        "));
              continue;
            }
            const id=variable();
            if (tokens[pos+1]==="|") {
              sequence("=","|");
              const arg=variable();
              expect("|");
              const path=segments(),ns=path.at(-2)!,fn=path.at(-1)!;
              sequence("(",arg,",");
              const capture=ident();
              expect(".");
              const accessor=ident();
              sequence("(",")",")",";");
              const source=binding(local.get(capture)?.split("<")[0] ?? "");
              const closure=source && resolveUse.enumClosure?.(path,source,accessor,uses);
              if (!closure || path.length<3 || bindings.has(ns) || local.has(ns) || captures.has(capture) ||
                  arg===ns || id===ns || arg===capture || tsName(ns)!==ns || !params.some(p=>p.startsWith(capture+": ")))
                throw new SyntaxError("無法確認閉包 "+id);
              if (namespaces.has(ns) && namespaces.get(ns)!==closure.spec)
                throw new SyntaxError("閉包模組名稱衝突 "+ns);
              namespaces.set(ns,closure.spec);
              prelude.add("import * as "+ns+" from "+JSON.stringify(closure.spec)+";");
              captures.set(capture," & { "+accessor+"(): "+closure.captured+" }");
              closures.set(id,closure);
              local.set(id,"closure");
              body.push("        let "+tsName(id)+" = ("+tsName(arg)+": "+closure.parameter+") => "+
                ns+"."+fn+"("+tsName(arg)+", "+tsName(capture)+"."+accessor+"());",...comments("        "));
              continue;
            }
            if (tokens[pos+1]!=="if") { initLocal(id,"        "); continue; }
            sequence("=","if");
            const test=ident();
            if (local.get(test)!=="u128") throw new SyntaxError("無法確認整數條件 "+test);
            sequence("==","0","{");
            const yes=value();
            sequence("}","else","{");
            const output=tsName(id);
            body.push("        let "+output+": "+yes.type+";",
              "        if ("+tsName(test)+" === 0n) {","            "+output+" = "+yes.code+";","        } else {");
            const scope=new Map(local);
            while (take("let")) initLocal(variable(),"            ");
            const no=value();
            sequence("}",";");
            if (yes.type!==no.type) throw new SyntaxError("條件分支型別不符 "+id);
            body.push("            "+output+" = "+no.code+";","        }",...comments("        "));
            local=scope;
            local.set(id,yes.type);
          }
          while (take("assert")) {
            standard(["assert","Option"]);
            sequence("!","(");
            const expr=option();
            expect(".");
            imports.add("assert");
            if (take("is_some_and")) {
              sequence("(","|");
              const arg=variable();
              sequence("|",arg,".");
              const method=ident(),spec=ctx.predicateSpec(expr.type,method);
              if (!spec || bindings.has(method) || local.has(method) || method===arg || tsName(method)!==method ||
                  arg==="assert" || method==="assert" || [...prelude].some(s=>s.startsWith("import { "+method+" } from ") && !s.endsWith(JSON.stringify(spec)+";")))
                throw new SyntaxError("無法確認列舉判斷方法 "+method);
              sequence("(",")",")");
              prelude.add("import { "+method+" } from "+JSON.stringify(spec)+";");
              body.push("        {","            const "+tsName(arg)+" = "+expr.code+";",
                "            assert("+tsName(arg)+" !== null && "+method+"("+tsName(arg)+"));","        }");
            } else {
              sequence("is_some","(",")");
              body.push("        assert("+expr.code+" !== null);");
            }
            sequence(")",";");
          }
          function localPredicate() {
            const prefix=take("!") ? "!" : "";
            const arg=ident(),type=local.get(arg);
            expect(".");
            const first=ident(),field=take(".") ? first : undefined;
            const method=field ? ident() : first;
            sequence("(",")");
            const source=type && binding(type.split("<")[0]);
            const call=tsName(arg)+"."+(field ? field+"." : "")+method+"()";
            if (!source || !resolveUse.borrowedPredicate?.(source,method,field))
              throw new SyntaxError("無法確認欄位判斷方法 "+call);
            return prefix+call;
          }
          function contextCondition() {
            if (peek()!=="self") return localPredicate();
            sequence("self",".");
            const first=ident(),implicit=tokens[pos+4]!=="(";
            if (!implicit) contextAccessor(first);
            const accessor=implicit ? first : ident();
            if (implicit) dereferenced.add(accessor);
            sequence("(",")",".");
            const fields=[ident()];
            while (take(".")) fields.push(ident());
            expect("==");
            const owner=ident(),source=binding(owner);
            expect("::");
            const variant=ident();
            const view=source && resolveUse.fieldPath?.(ctx.contextProviders,accessor,fields,source);
            if (!view || !resolveUse.unitVariants?.(owner,nested,source)?.includes(variant) ||
                bindings.has(view.name) || (contextViews.has(view.name) && contextViews.get(view.name)!==view.type))
              throw new SyntaxError("無法確認上下文欄位 "+fields.join("."));
            contextViews.set(view.name,view.type);
            const receiver=implicit ? "this.deref()" : "this."+first+"()";
            let test="("+receiver+"."+accessor+"() as "+view.name+")."+view.path.join(".")+" === "+owner+"."+variant;
            if (take("&&")) test+=" && "+localPredicate();
            return test;
          }
          function fieldAction(producers:Map<string,string>) {
            const receiver=ident(),type=local.get(receiver);
            expect(".");
            const field=ident();
            expect(".");
            const method=ident();
            sequence("(","self",",");
            const dest=value();
            expect(",");
            const flags=value();
            sequence(")",";");
            const parts=type?.match(/^(\w+)<(\$\w+), Self\["(\w+)"\]>$/);
            const place=dest.type.match(/^(\w+)<(\$\w+), Self\["(\w+)"\]>$/);
            const src=parts && binding(parts[1]),dst=place && binding(place[1]),mask=binding(flags.type);
            const view=mutable && src && dst && mask && parts && place && parts[2]==="$"+ctx.region &&
              parts[2]===place[2] && parts[3]===place[3] &&
              resolveUse.fieldAction?.(src,field,method,name,parts[3],dst,mask);
            if (!view || !parts || bindings.has(view.name) || (contextViews.has(view.name) && contextViews.get(view.name)!==view.type))
              throw new SyntaxError("無法確認欄位方法 "+receiver+"."+field+"."+method);
            // Require the backend to supply the method at its producer. The
            // call site then needs neither a cast nor a runtime adapter.
            const producer=abstractResults.get(producers.get(receiver) ?? "");
            const result=view.name+"<"+parts[2]+", Self>";
            if (!producer || (producer.view && producer.view!==result))
              throw new SyntaxError("無法確認欄位方法的回傳來源 "+receiver);
            if (!producer.view) {
              const line=defaults[producer.line],suffix=": "+type+";";
              if (!line.endsWith(suffix)) throw new SyntaxError("無法確認欄位方法的回傳型別 "+receiver);
              defaults[producer.line]=line.slice(0,-suffix.length)+": "+result+";";
              producer.view=result;
            }
            contextViews.set(view.name,view.type);
            body.push("            "+tsName(receiver)+"."+field+"."+method+
              "(this, "+dest.code+", "+flags.code+");");
          }
          if (result==="void" && take("if")) {
            const condition=value();
            if (condition.type!=="bool") throw new SyntaxError("條件必須是 bool");
            body.push("        if ("+condition.code+") {");
            do {
              if (take("else")) {
                expect("if");
                body.push("        } else if ("+contextCondition()+") {");
              }
              expect("{");
              const outer=local;
              local=new Map(local);
              body.push(...comments("            "));
              const producers=new Map<string,string>();
              projected("            ");
              while (take("let")) {
                const id=variable();
                if (tokens[pos+1]==="self" && tokens[pos+2]===".") producers.set(id,tokens[pos+3]);
                initLocal(id,"            ");
              }
              if (local.has(peek())) fieldAction(producers);
              else if (peek()!=="}") {
                sequence("self",".");
                const callee=ident(),args=argumentsList();
                expect(";");
                pending.push({callee,mutable,args:args.map(a=>a.type),result:"void"});
                body.push("            this."+callee+"("+args.map(a=>a.code).join(", ")+");");
              }
              expect("}");
              local=outer;
            } while (peek()==="else");
            body.push("        }");
            expect("}");
          } else if (result==="void" && take("}")) {
            // A guard-only default has no tail expression.
          } else if (take("if")) {
            body.push("        if ("+contextCondition()+") {");
            for (let i=0;i<2;i++) {
              if (i) { expect("else"); body.push("        } else {"); }
              expect("{");
              const outer=local;
              local=new Map(local);
              body.push(...comments("            "));
              while (take("let")) initLocal(variable(),"            ");
              const out=value();
              if (out.type!==result) throw new SyntaxError("條件分支型別不符 "+method);
              expect("}");
              body.push("            return "+out.code+";");
              local=outer;
            }
            expect("}");
            body.push("        }");
          } else if (take("match")) {
            const arg=ident(),owner=local.get(arg),source=owner && binding(owner);
            const variants=owner && source && resolveUse.unitVariants?.(owner,nested,source);
            if (!owner || !variants?.length || local.has(owner) || result==="void")
              throw new SyntaxError("無法確認列舉分支 "+arg);
            const remaining=new Set(variants);
            expect("{");
            body.push("        switch ("+tsName(arg)+") {");
            while (!take("}")) {
              sequence(owner,"::");
              const member=ident();
              if (!remaining.delete(member)) throw new SyntaxError("無效的列舉分支 "+member);
              sequence("=>","self",".");
              const callee=ident(),args=argumentsList();
              pending.push({callee,mutable,args:args.map(a=>a.type),result});
              body.push("            case "+owner+"."+member+": return this."+callee+"("+args.map(a=>a.code).join(", ")+");");
              if (!take(",")) { expect("}"); break; }
            }
            if (remaining.size) throw new SyntaxError("缺少列舉分支 "+arg);
            expect("}");
            body.push("        }");
          } else {
            if (result!=="void") throw new SyntaxError("無法確認預設方法回傳值 "+method);
            sequence("self",".");
            const callee=ident(),args=argumentsList();
            sequence(";","}");
            const field=args.length===1 && args[0].type.match(/^Self\["(\w+)"\]$/)?.[1];
            if (!directResults.has(callee) && field) {
              const declaration=ctx.parentTransform(callee,field,mutable,true);
              if (parentMethods.has(callee) && parentMethods.get(callee)!==declaration)
                throw new SyntaxError("父方法型別不一致 "+callee);
              parentMethods.set(callee,declaration);
            } else pending.push({callee,mutable,args:args.map(a=>a.type),result:"void"});
            body.push("        this."+callee+"("+args.map(a=>a.code).join(", ")+");");
          }
          if (blockImports) frames.shift();
          for (const region of regionsInScope) baseRegions.add("$"+region);
          const self="this: Self & "+name+"<"+selfArgs.join(", ")+">";
          defaults.push(...lines.splice(start),"    "+signature(self)+" {",...body,"    }");
          continue;
        }
        // Keep the parent intersection intact. Only the forwarded methods
        // and their abstract targets need an executable base class.
        if (!canMove || generic || docs.size || bindings.has("Base") || !["self","if","assert_eq"].includes(peek()))
          throw new SyntaxError("尚未支援複合 trait 預設方法 "+method);
        const prefix:string[]=bodyComments;
        function projected(arg:string,expected?:string) {
          const field=ident(),param=params.find(p=>p.startsWith(arg+": "));
          const match=param?.slice(arg.length+2).match(/^(\w+)<(Self\["\w+"\])>$/);
          const named=(id:string)=>uses.find(u=>!u.glob && !u.vis && u.local===id);
          const binding=match && named(match[1]);
          if (!match || !binding || !resolveUse.genericField?.(binding,field,match[2],
              expected && named(expected) || expected))
            throw new SyntaxError("無法確認泛型欄位 "+arg+"."+field);
          return tsName(arg)+"."+field;
        }
        if (take("assert_eq")) {
          const names=["assert_eq","None","Option"];
          if (names.some(id=>bindings.has(id) || params.some(p=>p.startsWith(id+": "))) ||
              !resolveUse.standardPrelude?.(nested,names,privateGlobs))
            throw new SyntaxError("無法確認 Option 斷言 "+method);
          sequence("!","(");
          const arg=ident();
          expect(".");
          const read=projected(arg);
          sequence(",","None",")",";");
          imports.add("assert_eq");
          prefix.push("        assert_eq("+read+", null);",...comments("        "));
        }
        if (take("if")) {
          sequence("let","Some","(");
          const inner=ident();
          sequence(")","=");
          const option=ident();
          expect("{");
          const value=ident();
          sequence("=","self",".");
          const transform=ident();
          sequence("(",value,",",inner,")",";","}");
          const field=params.find(p=>p.startsWith(value+": "))?.match(/: Self\["(\w+)"\]$/)?.[1];
          const names=["Option","Some","bool"];
          if (!field || !mutables.has(value) || inner===value || inner==="_" || methods.has(transform) ||
              !params.includes(option+": Option<bool>") || names.some(id=>bindings.has(id)) ||
              !resolveUse.standardPrelude?.(nested,names,privateGlobs))
            throw new SyntaxError("無法確認 Option 轉送 "+method);
          const declaration=context.parentTransform(transform,field,mutable);
          if (parentMethods.has(transform) && parentMethods.get(transform)!==declaration)
            throw new SyntaxError("父方法型別不一致 "+transform);
          parentMethods.set(transform,declaration);
          const slot=tsName(option),local=tsName(value);
          prefix.push("        if ("+slot+" !== null) {",
            "            "+local+" = this."+transform+"("+local+", "+slot+");","        }");
        }
        sequence("self",".");
        const callee=ident(),target=methods.get(callee),decl=targets.get(callee);
        // For a later declaration, defer the signature check to the end
        // of the trait. A projection still needs a known parameter type.
        const forward=!target && result==="void" && directResults.get(callee)==="void";
        if (!forward && (!target || !decl || (decl.mutable && !mutable) || target.result!==result))
          throw new SyntaxError("無法確認轉送方法 "+callee);
        const args:string[]=[],types:string[]=[];
        expect("(");
        while (!take(")")) {
          const arg=peek(),param=target?.params[args.length];
          const expected=param?.slice(param.indexOf(": ")+2);
          const value=flagValue() ?? checkedConstructor();
          if (value) {
            if (params.some(p=>p.startsWith(arg+": "))) throw new SyntaxError("方法參數遮蔽 "+arg);
            types.push(arg);
            args.push(value);
          } else {
            ident();
            if (take(".")) {
              if (!expected) throw new SyntaxError("無法確認轉送方法 "+callee);
              types.push(expected);
              args.push(peek()==="map" && tokens[pos+1]==="(" ? iteratorMap(arg,params,expected) : projected(arg,expected));
            } else {
              const actual=params.find(p=>p.startsWith(arg+": "));
              if (!actual) throw new SyntaxError("無法確認轉送方法 "+callee);
              types.push(actual.slice(arg.length+2));
              args.push(tsName(arg));
            }
          }
          if (!forward && types.at(-1)!==expected) throw new SyntaxError("無法確認轉送方法 "+callee);
          if (!take(",")) { expect(")"); break; }
        }
        if (result==="void") take(";");
        expect("}");
        if (forward) pending.push({callee,mutable,args:types,result});
        else if (args.length!==target?.params.length) throw new SyntaxError("無法確認轉送方法 "+callee);
        // Calls to an earlier default must still dispatch through this,
        // so an override of the intermediate method remains observable.
        targets.set(method,{mutable});
        if (decl?.move) {
          for (let i=decl.move.start;i<=decl.move.index;i++) moved.add(i);
          for (const id of decl.move.regions) baseRegions.add(id);
        }
        for (const id of usedRegions) baseRegions.add(id);
        const leading=lines.splice(start);
        forwarding.set(method,{callee,line:defaults.length+leading.length});
        defaults.push(...leading,"    "+signature("this: Self & this")+" {",...prefix,
          "        "+(result==="void" ? "" : "return ")+"this."+callee+"("+args.join(", ")+");","    }");
        continue;
      }
      if (associated && take("{")) {
        hasDefault=true;
        if (inherited && take("match")) {
          sequence("&","self",".");
          const accessor=ident();
          sequence("(",")");
          const fields:string[]=[];
          while (take(".")) fields.push(ident());
          expect("{");
          const owner=peek(),binding=uses.find(u=>!u.vis && !u.glob && u.local===owner);
          const view=binding && resolveUse.fieldPath?.(parentUses,accessor,fields,binding);
          const variants=binding && resolveUse.unitVariants?.(owner,nested,binding);
          if (!view || !variants || !fields.length || params.length || bindings.has(view.name) ||
              (views.has(view.name) && views.get(view.name)!==view.type)) throw new SyntaxError("無法確認欄位路徑 "+fields.join("."));
          views.set(view.name,view.type);
          const remaining=new Set(variants);
          const arms:string[]=[];
          while (peek()===owner) {
            sequence(owner,"::");
            const variant=ident();
            sequence("=>","self",".");
            const callee=ident(),target=inherited.get(callee);
            if (!remaining.delete(variant) || !target || target.params.length || target.result!==result)
              throw new SyntaxError("無法確認列舉分支 "+variant);
            sequence("(",")",",");
            arms.push("=== "+owner+"."+variant+") return this."+callee+"();");
          }
          const local=ident();
          if (!arms.length || !remaining.size || local==="_" || bindings.has(local) || tsName(local)!==local)
            throw new SyntaxError("無效的 match 綁定 "+local);
          expect("=>");
          const macro=ident();
          sequence("!","(");
          const message=stringLiteral();
          sequence(",",local,")");
          take(",");
          sequence("}","}");
          if (!/^"[^{}]*\{:\?\}"$/.test(message) || !uses.some(u=>!u.glob && u.local===macro) || local===macro || local===owner)
            throw new SyntaxError("未支援的錯誤格式");
          (directives.bugCalls ??= new Set()).add(macro);
          // Only implicit ordinal enums reach this branch. An indexed array
          // preserves Debug names without a dynamic property lookup in AOT.
          lines.push("    "+signature("this: Self & this")+" {",
            "        const "+local+" = (this."+accessor+"() as "+view.name+")."+view.path.join(".")+";",
            ...arms.map(a=>"        if ("+local+" "+a),
            "        return "+macro+"("+message.slice(0,-5)+'" + '+JSON.stringify(variants)+"["+local+"]);","    }");
          continue;
        }
        if (inherited && paramsByName.has(peek()) && result==="bool") {
          const param=ident(),owner=paramsByName.get(param)!;
          expect(".");
          const callee=ident(),args:string[]=[];
          expect("(");
          do {
            sequence("self",".");
            args.push(ident());
            sequence("(",")");
          } while (take(","));
          sequence(")","}");
          const binding=uses.find(u=>!u.vis && !u.glob && u.local===owner);
          const types=binding && resolveUse.predicate?.(parentUses,binding,callee,args);
          if (!types || selfArgs.length!==2 || params.length!==1 || params[0]!==param+": "+owner+"<"+selfArgs[0]+">")
            throw new SyntaxError("無法確認查詢方法 "+callee);
          const methods=predicates.get(owner) ?? new Map<string,string>();
          methods.set(callee,callee+"("+types.map((t,i)=>"arg"+i+": "+t).join(", ")+"): boolean;");
          predicates.set(owner,methods);
          lines.push("    "+signature("this: Self")+" {",
            "        return "+param+"."+callee+"("+args.map(id=>"this."+id+"()").join(", ")+");","    }");
          continue;
        }
        if (inherited && !nested.length && peek()==="use" && tokens[pos+2]==="::" && tokens[pos+3]==="*" &&
            tokens[pos+4]===";" && tokens[pos+5]==="match" && paramsByName.get(tokens[pos+6])===tokens[pos+1]) {
          const owner=tokens[pos+1];
          const binding=uses.find(u=>!u.vis && !u.glob && u.local===owner);
          const branches=binding && resolveUse.tupleDispatch?.(binding,uses);
          if (branches) {
            erasedPositions.add(pos+1);
            sequence("use",owner,"::","*",";","match");
            const subject=ident();
            expect("{");
            lines.push("    "+signature("this: Self & this")+" {","        switch ("+subject+"[0]) {");
            while (!take("}")) {
              const variant=ident(),fields=branches.get(variant);
              if (!fields || paramsByName.has(variant)) throw new SyntaxError("未知或重複的列舉變體 "+variant);
              branches.delete(variant);
              erasedPositions.add(pos-1);
              const locals=new Map<string,number>();
              if (fields.length) {
                expect("(");
                for (let i=0;i<fields.length;i++) {
                  if (i) expect(",");
                  const id=ident();
                  if (id==="_") continue;
                  if (locals.has(id) || id===subject || tsName(id)!==id) throw new SyntaxError("無效的列舉綁定 "+id);
                  locals.set(id,i);
                }
                take(",");
                expect(")");
              }
              sequence("=>","self",".");
              const callee=ident(),target=inherited.get(callee) ?? methods.get(callee);
              if (!target || callee===method || target.result!==result) throw new SyntaxError("無法確認轉送方法 "+callee);
              expect("(");
              const values:string[]=[],captures:string[]=[];
              for (const param of target.params) {
                if (values.length) expect(",");
                const id=ident(),index=locals.get(id);
                if (index===undefined || !fields[index] || !param.endsWith(": "+fields[index]))
                  throw new SyntaxError("列舉欄位型別不符 "+id);
                const access=subject+"["+(index+1)+"]";
                // Keep descriptive bindings, inline short positional names.
                if (id.length>access.length) captures[index+1]=id;
                values.push(captures[index+1] ?? access);
              }
              expect(")");
              if (!take(",") && peek()!=="}") throw new SyntaxError("match 分支缺少逗號");
              const call="return this."+callee+"("+values.join(", ")+");";
              lines.push("            case "+JSON.stringify(variant)+": "+(captures.length ?
                "{ const ["+captures.join(", ")+"] = "+subject+"; "+call+" }" : call));
            }
            if (branches.size) throw new SyntaxError("match 缺少變體 "+[...branches.keys()].join(", "));
            expect("}");
            lines.push("        }","    }");
            continue;
          }
        }
        const bodyComments=comments("        ");
        if (inherited && !nested.length && peek()==="self" && tokens[pos+3]==="(" && paramsByName.has(tokens[pos+4]) &&
            tokens[pos+5]==="." && tokens[pos+7]==="(") {
          sequence("self",".");
          const callee=ident(),target=methods.get(callee);
          expect("(");
          const param=ident();
          expect(".");
          const accessor=ident();
          sequence("(",")",")","}");
          const receiver=uses.find(u=>!u.vis && !u.glob && u.local===paramsByName.get(param));
          const expected=uses.find(u=>!u.vis && !u.glob && target?.params[0]?.endsWith(": "+u.local));
          if (!receiver || !expected || target?.params.length!==1 || target.result!==result ||
              !resolveUse.enumAccessor?.(receiver,accessor,expected)) throw new SyntaxError("無法確認列舉方法 "+accessor);
          lines.push("    "+signature("this: Self & this")+" {",
            ...bodyComments,"        return this."+callee+"("+param+"."+accessor+"());","    }");
          continue;
        }
        if (bodyComments.length) throw new SyntaxError("未支援的 trait 方法註解位置");
        if (inherited && peek()==="use") {
          const indent="        ";
          const prefix=enterBlock(indent);
          skipUse();
          expect("match");
          const subject=ident(),owner=paramsByName.get(subject);
          const members=owner && unitVariants(owner);
          if (!owner || !members) throw new SyntaxError("需要已匯入的無資料列舉 "+subject);
          const body=unitMatch(subject,owner,members,indent,()=>{
            sequence("self",".");
            const callee=ident(),target=inherited.get(callee);
            if (!target || target.params.length || target.result!==result)
              throw new SyntaxError("無法確認父 trait 方法 "+callee);
            sequence("(",")");
            return "return this."+callee+"();";
          });
          expect("}");
          frames.shift();
          lines.push("    "+signature("this: Self & this")+" {",...prefix,indent+body,"    }");
          continue;
        }
        if (peek()==="let" && tokens[pos+1]==="_") {
          const unused=new Set<string>();
          while (take("let")) {
            sequence("_","=");
            const id=ident();
            if (!paramsByName.has(id) || unused.has(id)) throw new SyntaxError("無法確認忽略的參數 "+id);
            unused.add(id);
            expect(";");
          }
          const note=comments("        ");
          const value=ident();
          if (unused.has(value) || !params.includes(value+": "+result)) throw new SyntaxError("預設方法回傳型別不符 "+method);
          expect("}");
          lines.push("    "+signature("this: Self")+" {",...[...unused].map(id=>"        void "+id+";"),
            ...note,"        return "+value+";","    }");
          continue;
        }
        if (result==="void" && take("}")) {
          lines.push("    "+signature("this: Self")+" {}");
          continue;
        }
        if (params.includes(peek()+": (self: Self) => "+result)) {
          const callback=ident();
          sequence("(","self",")","}");
          lines.push("    "+signature("this: Self")+" {","        return "+callback+"(this);","    }");
          continue;
        }
        // A default method can forward its parameters to another trait method.
        sequence("self",".");
        const callee=ident();
        expect("(");
        const args:string[]=[];
        while (!take(")")) {
          const arg=ident();
          if (params.some(p=>p.startsWith(arg+": "))) args.push(arg);
          else if (arg==="None" && !bindings.has(arg)) args.push("null");
          else throw new SyntaxError("未支援的轉送參數 "+arg);
          if (!take(",")) { expect(")"); break; }
        }
        if (take(".")) {
          sequence("map","(","|","(");
          const fields:string[]=[];
          while (!take(")")) {
            fields.push(ident());
            if (!take(",")) { expect(")"); break; }
          }
          expect("|");
          const selected=ident();
          const slot=fields.indexOf(selected);
          if (slot<0 || selected==="_" || fields.some((f,i)=>i!==slot && f!=="_") ||
              args.includes("null") || !result.startsWith("Option<") || result.startsWith("Option<Option<") || bindings.has("Option"))
            throw new SyntaxError("無法確認 Option tuple 投影 "+method);
          sequence(")","}");
          delegates.push({callee,args,projection:{slot,size:fields.length,result,params}});
          lines.push("    "+signature("this: Self & this")+" {",
            "        return this."+callee+"("+args.join(", ")+")?.["+slot+"] ?? null;","    }");
          continue;
        }
        expect("}");
        delegates.push({callee,args});
        const self="this: Self & "+name+"<"+selfArgs.join(", ")+">";
        lines.push("    "+signature(self)+" {",
          "        return this."+callee+"("+args.join(", ")+");","    }");
      } else {
        expect(";");
        if (canMove && !generic) targets.set(method,{mutable,move:defaults.length ? undefined : {start,index:lines.length,regions:usedRegions}});
        // Preserve source order once the executable base has started.
        if (canMove && defaults.length) {
          for (const id of usedRegions) baseRegions.add(id);
          defaults.push(...lines.splice(start),"    abstract "+signature("this: Self")+";");
          abstractResults.set(method,{line:defaults.length-1});
          continue;
        }
        required.push(lines.length);
        lines.push("    "+signature(associated ? "this: Self" : "this: this")+";");
      }
    }
    for (const id of dereferenced) if (methods.has(id) || parentMethods.has(id))
      throw new SyntaxError("本地方法遮蔽解參照 "+id);
    for (const {callee,mutable,args,result} of pending) {
      const target=methods.get(callee);
      if (!target || !receivers.has(callee) || (receivers.get(callee) && !mutable) ||
          target.result!==result || target.params.length!==args.length ||
          target.params.some((param,i)=>param.slice(param.indexOf(": ")+2)!==args[i]))
        throw new SyntaxError("無法確認後續方法 "+callee);
    }
    if (context) for (const field of associated!) {
      if (field!==context.slot && !context.fields.has(field)) throw new SyntaxError("未知的關聯型別 "+field);
    }
    if (context) for (const [id,ref] of context.boundTypes) {
      const args=typeUses.get(id),regions=lifetimeUses.get(id);
      if (args && (!regions || regions.size!==1 || !regions.has(ref.lifetimes) ||
          [...args].some(count=>count<ref.minimum || count>ref.arity)))
        throw new SyntaxError("無法確認父 trait 匯入型別參數 "+id);
    }
    if (context && !defaults.length) for (const id of helpers) imports.add("type "+id);
    if (context && defaults.length) {
      if (contextDefaults) throw new SyntaxError("複合 trait 預設方法名稱衝突");
      contextDefaults=true;
      for (const line of context.imports) prelude.delete(line);
      if (prelude.delete("type Option<T> = T | null;")) helpers.add("Option");
      if (prelude.delete("type bool = boolean;")) helpers.add("bool");
      for (const entry of imports) if (entry.startsWith("type ")) {
        if (!imports.has(entry.slice(5))) helpers.add(entry.slice(5));
        imports.delete(entry);
      }
      extended?.finish(defaults);
      records.finish(prelude);
      for (const line of context.project([...helpers],contextViews)) prelude.add(line);
      const constraint="<"+selfArgs.join(", ")+" extends Context<$"+context.region+", Self>>";
      lines[0]=lines[0].replace(generics,constraint);
      const abstract=lines.filter((_,i)=>moved.has(i)).map(line=>line.trimStart().startsWith("//") ? line : "    abstract "+line.trimStart());
      const rest=lines.filter((_,i)=>!moved.has(i));
      // A forwarder may precede its target. Propagate the required receiver
      // through the call chain after all default signatures are known.
      for (const target of contextMethods) {
        for (const [method,{callee,line}] of forwarding) {
          if (callee!==target || contextMethods.has(method)) continue;
          contextMethods.add(method);
          defaults[line]=defaults[line].replace("this: Self & this","this: Self & "+name+"<"+selfArgs.join(", ")+">");
        }
      }
      const body=[...abstract,...[...parentMethods.values()].map(s=>"    abstract "+s),...defaults];
      // Forward only lifetimes used as type arguments in the extracted methods.
      const regions=selfArgs.filter(id=>baseRegions.has(id));
      const args=["Self",...regions].join(", ");
      const params=[contextMethods.size ? "Self extends Context<$"+context.region+", Self>" : "Self extends Types",...regions.map(id=>id+" = unknown")].join(", ");
      lines.length=0;
      lines.push(...rest,"} & Base<"+args+">","","export abstract class Base<"+params+"> {",...body);
    }
    if (hasDefault) {
      for (const {callee,args,projection} of delegates) {
        const target=methods.get(callee);
        if (!target || target.params.length!==args.length ||
            args.some((arg,i)=>arg==="null" && !target.params[i].includes(": Option<")))
          throw new SyntaxError("無法確認轉送方法 "+callee);
        if (projection) {
          const {params,result}=target;
          const fields=result.startsWith("Option<") && tupleFields.get(result.slice(7,-1));
          if (!fields || fields.length!==projection.size || projection.result!=="Option<"+fields[projection.slot]+">" ||
              args.some((arg,i)=>!projection.params.includes(arg+params[i].slice(params[i].indexOf(":")))))
            throw new SyntaxError("無法確認 Option tuple 投影 "+callee);
        }
      }
      lines[0]="export abstract class "+name+generics+(inherited ? " extends "+base+"<Self>" : "")+" {";
      if (basis && !inherited && selfArgs.length===1) localTraits.set(name,{basis,methods});
      for (const i of required) lines[i]="    abstract "+lines[i].trimStart();
    }
    if (basis && selfArgs.length===2 && (!inherited || !required.length))
      traitBounds.set(name,{basis,region:selfArgs[0].slice(1),parents,bounds,index:items.length});
    if (inherited && !hasDefault) throw new SyntaxError("未支援無預設方法的繼承 trait");
    if (!methods.size) throw new SyntaxError("未支援空 trait");
    if (!associated && !hasDefault && !generics && !base && !context && !basis) objectTraits.set(name,methods);
    associated=undefined;
    return [...lines,"}"].join("\n");
  }

  // A static conversion trait with one argument and a Self return type.
  const conversions=new Map<string,string>();
  const implementations=new Set<string>();
  function conversionTrait() {
    const name=ident();
    expect("<");
    const param=ident();
    sequence(">","{","fn");
    const method=ident();
    expect("(");
    const arg=ident();
    sequence(":",param,")","->","Self",";","}");
    conversions.set(name,method);
    return "export type "+name+"<"+param+", Self> = { "+method+"("+arg+": "+param+"): Self };";
  }
  let renderImpl:(()=>void)|undefined;
  function implType(inline:Map<string,string>,kind:"trait"|"receiver") {
    const qualified=peek()==="::" || tokens[pos+1]==="::";
    // An unqualified inherent impl names its receiver directly. Avoid
    // looking up that receiver (or the dyn keyword) as an imported trait.
    if (!qualified && kind==="trait") {
      if (peek()==="dyn") throw new SyntaxError("尚未支援動態 trait 固有實作");
      const after=tokens[pos+1]==="<" ? turbofish(tokens,pos+1)?.next : pos+1;
      if (after && ["{","where"].includes(tokens[after])) {
        const name=peek();
        const ref=resolveUse.implPath?.([name],nested,"inherent");
        if (!ref && !localTypes.has(name)) throw new SyntaxError("無法解析實作路徑 "+name);
        throw new SyntaxError((ref?.local || localTypes.has(name) ? "尚未支援本地泛型固有實作 " : "尚未支援跨模組固有實作 ")+name);
      }
      if (traitNames.has(peek())) {
        const name=ident();
        return {name,code:tsName(name),local:true};
      }
    }
    const local=!qualified && kind==="receiver" && localTypes.has(peek());
    if (!qualified && !local) {
      const name=peek();
      if (!importedTypeName(name,kind==="trait")) throw new SyntaxError((kind==="trait" ? "需要匯入 trait " : "需要匯入實作型別 ")+name);
      return {name,code:type(),local:false};
    }
    const start=pos,path=segments();
    for (let i=start;i<pos;i++) erasedPositions.add(i);
    const {args,regions}=typeArguments(path.join("::"));
    const inherent=kind==="trait" && (peek()==="{" || peek()==="where");
    const ref=resolveUse.implPath?.(path,nested,inherent ? "inherent" : kind);
    if (!ref) throw new SyntaxError("需要模組解析器 "+path.join("::"));
    if (args.length!==ref.arity || regions.length!==ref.lifetimes)
      throw new BindingConflict("無法確認型別參數 "+path.join("::"));
    if (inherent) throw new SyntaxError("尚未支援跨模組固有實作 "+path.join("::"));
    let name=path.at(-1)!;
    if (ref.local) {
      if (kind==="trait" || !localTypes.has(name) || layouts.has(name))
        throw new SyntaxError("不支援的本地實作路徑 "+path.join("::"));
    } else {
      const prior=uses.find(u=>!u.glob && !u.vis && u.local!=="_" && u.path.join("::")===path.join("::"));
      if (prior) name=prior.local;
      else {
        if (bindings.has(name) || implicit.has(name) || tokens.some((t,i)=>t===name && tokens[i-1]!=="::"))
          name="$"+path.filter(Boolean).join("$");
        if (implicit.has(name)) throw new BindingConflict("隱含匯入名稱衝突 "+name);
        implicit.set(name,{path,local:name,vis:"",glob:false});
        inline.set(name,tsName(name));
      }
      traitTypes.add(name);
      const arities=typeUses.get(name) ?? new Set<number>();
      arities.add(args.length);
      typeUses.set(name,arities);
      const lifetimes=lifetimeUses.get(name) ?? new Set<number>();
      lifetimes.add(regions.length);
      lifetimeUses.set(name,lifetimes);
    }
    return {name,code:withRegions(tsName(name),regions,args,regions.length>0),local:ref.local};
  }
  // A separate impl module exports a method table. ThisType contextualizes
  // the receiver without requiring a runtime constructor for the Rust type.
  function methodImpl(docs:string[]) {
    if (bindings.has("impl") || implementations.has("impl")) throw new SyntaxError("實作名稱衝突 impl");
    implementations.add("impl");
    const generics=regionParameters();
    inSignature=true;
    const inline=new Map<string,string>();
    const trait=implType(inline,"trait");
    expect("for");
    // References and tuples are types, not import names. Resolve their
    // component paths through the ordinary signature type parser.
    const composite=peek()==="&" || peek()==="(";
    const target=composite ? undefined : implType(inline,"receiver");
    const receiver=target ? undefined : type("implReceiver");
    const methods=new Map<string,number>();
    const signatures=new Map<string,{mutable:boolean;params:string[]}>();
    directives.methodImpl={name:trait.name,localTrait:trait.local,importedReceiver:target?.local ? undefined : target?.name,inline,methods};
    expect("{");
    // Import providers are verified after all method signatures are parsed.
    const index=items.length;
    const ref=({name,code}:typeof trait)=>inline.has(name)
      ? inline.get(name)!+code.slice(tsName(name).length) : code;
    const header=()=>"export const impl = "+generics+"(): "+ref(trait)+" & ThisType<"+(target ? ref(target) : receiver)+"> => ({";
    const lines:string[]=[];
    renderImpl=()=>{
      // A local trait can be declared after its impl.
      if (trait.local) {
        const required=objectTraits.get(trait.name);
        if (!required) throw new SyntaxError("尚未支援本地 trait 實作 "+trait.name);
        const typeOf=(param:string)=>param.slice(param.indexOf(":")+1);
        for (const [method,{params,mutable}] of signatures) {
          const decl=required.get(method);
          if (!decl || decl.mutable!==mutable || decl.result!=="void" || decl.params.length!==params.length ||
              params.some((param,i)=>typeOf(param)!==typeOf(decl.params[i])))
            throw new SyntaxError("實作與 trait 方法不符 "+trait.name);
        }
        if (methods.size!==required.size) throw new SyntaxError("實作與 trait 方法不符 "+trait.name);
      }
      items[index]=[...docs,header(),...lines,"});"].join("\n");
    };
    while (true) {
      lines.push(...comments("    "));
      if (take("}")) break;
      expect("fn");
      const method=ident();
      if (methods.has(method)) throw new SyntaxError("重複的 trait 方法 "+method);
      const receiverMutable=tokens[pos+2]==="mut";
      const params=parameters(true);
      if (trait.local) signatures.set(method,{mutable:receiverMutable,params});
      if (peek()==="->") throw new SyntaxError("尚未支援有回傳值的 trait 實作 "+trait.name+"::"+method);
      methods.set(method,params.length);
      expect("{");
      lines.push("    "+method+"("+params.join(", ")+") {",...comments("        "),"    },");
      expect("}");
    }
    if (!methods.size) throw new SyntaxError("未支援空 impl");
    inSignature=false;
    items.push("");
  }
  function conversionImpl() {
    const trait=ident(),method=conversions.get(trait)!;
    expect("<");
    const input=ident();
    sequence(">","for");
    const target=type();
    const members=unitVariants(target);
    if (!members || !target.includes(".")) throw new SyntaxError("需要完整的目標列舉路徑 "+target);
    const namespace=target.split(".").at(-1)!+trait;
    if (bindings.has(namespace) || implementations.has(namespace)) throw new SyntaxError("實作名稱衝突 "+namespace);
    implementations.add(namespace);
    sequence("{","fn",method);
    const params=parameters();
    if (params.length!==1 || !params[0].endsWith(": "+input)) throw new SyntaxError("實作參數與 trait 不符");
    sequence("->","Self");
    const body=block("    ");
    for (const result of body.matchAll(/\breturn\s+([^;]+);/g)) {
      if (!result[1].startsWith("Self.") || !members.includes(result[1].slice(5)))
        throw new SyntaxError("需要 Self 的列舉變體 "+result[1]);
    }
    expect("}");
    // A named class keeps the enum lookup static even for detached calls.
    // Avoid shadowing imported paths, variant names and the parameter.
    let local="T";
    while(bindings.has(local) || local===target.split(".")[0] || local===input ||
          params[0].startsWith(local+":") || body.includes(local+"."))local+="_";
    const methodBody=body.replace(/^\{\n/,"{\n        const {Self} = "+local+";\n");
    if(methodBody===body)throw new SyntaxError("需要列舉轉換區塊 "+method);
    return ["export const "+namespace+" = class "+local+" {",
      "    static get Self() { return "+target+"; }",
      "    static "+method+"("+params[0]+") "+methodBody,"};"].join("\n");
  }

  const afterDefinition=new Map<string,string[]>();
  let privateConstants=false;
  const localDeclarations=new Set<string>();
  const definitionPositions=new Map<string,number>();
  const structs=new Set<string>();
  function recordDefinition(name:string) {
    definitionPositions.set(name,items.length);
    afterDefinition.set(name,[]);
  }
  const derives=new Set<string>();
  const directives: Directives = {uses: [], modules: [], compat:imports, payloadTypes, receiverTypes, afterDefinition, derives};
  while (pos < tokens.length) {
    const docs: string[] = [];
    while (peek()?.startsWith("//")) docs.push(tokens[pos++]);
    if (pos === tokens.length) break;
    const call=indexCalls.get(pos);
    if (call) {
      const {name,constants}=call.index;
      for (;pos<call.end;pos++) erasedPositions.add(pos);
      items.push([...docs,"export { "+name+" };",...[...constants].map(([id,value])=>
        "export const "+id+" = "+value+" as "+name+";")].join("\n"));
      continue;
    }
    const moduleCount = directives.modules.length;
    const firstUse=directives.uses.length;
    const next = readDirective(tokens, pos, directives);
    if (next !== pos) {
      // A module alias may also occur in a type or a later use. Count
      // every occurrence outside this directive, even erased positions.
      for (const u of directives.uses.slice(firstUse)) if (u.selfImport && !u.vis && u.local!=="_" &&
          !tokens.some((t,i)=>(i<pos || i>=next) && (t===u.local || t==="r#"+u.local)))
        (directives.unusedSelf ??= new Set()).add(u);
      for (let j=pos;j<next;j++) erasedPositions.add(j);
      pos = next;
      const mod = directives.modules[moduleCount];
      if (mod && !mod.body && docs.length) mod.comments=docs;
      if (mod?.body) {
        // A private inline module with no members needs no TS namespace.
        // Preserve its binding and any attached examples as inert comments.
        if(!mod.vis && mod.body.every(t=>t.startsWith("//"))){
          items.push([...docs,...mod.body,"const "+tsName(mod.name)+" = {}"].join("\n"));
          continue;
        }
        const body = renderItems(mod.body,compatPath,resolveUse,[...nested,mod.name],hoisted,imports,undefined,directives);
        const object=!!directives.inheritedEnums;
        const head=object ? "const "+tsName(mod.name)+" =" : "namespace "+tsName(mod.name);
        items.push((mod.vis ? "export " : "")+head+" {\n"+
          body.trimEnd().replace(/^./gm,"    $&")+"\n}"+(object ? ";" : ""));
      }
      continue;
    }
    const itemDerives:string[]=[];
    while (take("#")) {
      if(peek()==="!"&&tokens[pos+1]==="[")
        throw attributeError(tokens.slice(pos+2,groupEnd(tokens,pos+1)-1),true);
      expect("[");
      const attr=metadata(pos-2);
      if(attr){
        docs.push(attr,...comments(""));
        continue;
      }
      if (peek()!=="derive" && itemDerives.length) {
        const start=pos-2;
        const helper=ident();
        const owner=itemDerives.find(name=>resolveUse.isDerive?.(name,nested,helper));
        if (!owner) throw new SyntaxError("未由目前 derive 宣告的項目屬性 "+helper);
        helperOptions(false);
        expect("]");
        (directives.helperDerives??=new Set()).add(owner);
        docs.push(helperComment(start),...comments(""));
        continue;
      }
      if(peek()!=="derive")throw attributeError(tokens.slice(pos,groupEnd(tokens,pos-1)-1));
      expect("derive");
      expect("(");
      const traits: string[] = [];
      do {
        erasedPositions.add(pos);
        const trait = ident();
        if (!["Debug", "Default", "Copy", "Clone", "Eq", "PartialEq", "PartialOrd", "Ord", "Hash"].includes(trait) &&
            !(uses.some(u=>u.local===trait) && resolveUse.isDerive?.(trait,nested))) {
          throw new SyntaxError("不支援的 derive");
        }
        derives.add(trait);
        itemDerives.push(trait);
        traits.push(trait);
      } while (take(","));
      expect(")");
      expect("]");
      docs.push(`// #[derive(${traits.join(", ")})]`,...comments(""));
    }
    if (peek()==="static" && (stringItemEnd(tokens,pos) || tokens[pos+2]===":" && tokens[pos+3]==="[")) {
      pos++;
      privateConstants=true;
      items.push([...docs,staticItem().replace(/^export /,"")].join("\n"));
      continue;
    }
    if (peek()==="fn" || peek()==="const") {
      const constant=take("const");
      if (!constant) expect("fn");
      privateConstants ||= constant;
      const item=constant ? constItem() : functionItem();
      items.push([...docs, item.replace(/^export /, "")].join("\n"));
      continue;
    }
    if (take("impl")) {
      const name=peek();
      if (simpleTraits.has(name) && tokens[pos+1]==="for" && !nested.length) {
        const signatures=simpleTraits.get(name)!;
        sequence(name,"for");
        erasedPositions.add(pos);
        const ty=ident(),binding=uses.find(u=>!u.vis && !u.glob && u.local===ty);
        if (!binding || resolveUse.standardIdentity?.(binding)!=="never" || bindings.has("impl") || neverImpl)
          throw new SyntaxError("無法確認空型別 "+ty);
        neverImpl=true;
        boundImports.add(ty);
        prelude.add("type "+ty+" = never;");
        const lines=["export const impl = {"],remaining=new Map(signatures);
        expect("{");
        while (!take("}")) {
          expect("fn");
          const id=ident();
          sequence("(","&","self",")","->");
          const result=type();
          if (remaining.get(id)!==result) throw new SyntaxError("空型別實作簽名不符 "+id);
          remaining.delete(id);
          sequence("{","match","*","self","{","}","}");
          lines.push("    "+id+"(this: "+ty+"): "+result+" { return this; },");
        }
        if (remaining.size) throw new SyntaxError("空型別實作不完整");
        items.push([...docs,...lines,"};"].join("\n"));
        continue;
      }
      const index=localIndexes.get(name);
      if (index && tokens[pos+1]==="{") {
        // The generated provider already owns this namespace. Account for
        // every item before accepting the block, including trailing methods.
        const end=groupEnd(tokens,pos+1);
        const body=tokens.slice(pos+2,end-1).filter(t=>!t.startsWith("//"));
        for (let i=0;i<body.length;) {
          const id=body[i+2],key=name+"::"+id;
          const after=body.indexOf(";",i)+1;
          if (after<=i || index.associated.get(id)?.source!==body.slice(i,after).join(" ") ||
              emittedIndexConstants.has(key))
            throw new SyntaxError("未支援或重複的索引實作 "+name);
          emittedIndexConstants.add(key);
          i=after;
        }
        for (let i=pos-1;i<end;i++) erasedPositions.add(i);
        pos=end;
        continue;
      }
      if (name==="<" && tokens[pos+1]==="'") {
        const blanket=tokens[pos+3]==="," && tokens[pos+4]!=="'" && tokens[pos+5]===">" &&
          traitBounds.has(tokens[pos+6]);
        if (blanket) items.push([...docs,blanketImpl()].join("\n"));
        else methodImpl(docs);
        continue;
      }
      if (conversions.has(name)) {
        items.push([...docs,conversionImpl()].join("\n"));
        continue;
      }
      if (!nested.length && tokens[pos+1]==="for" && tokens[pos+3]==="{" && positionalRecords.has(tokens[pos+2]) &&
          !bindings.has("impl") && !implementations.has("impl") && resolveUse.recordIndex) {
        const forward=tupleTraitForward(tokens,pos,resolveUse.recordIndex().scope,positionalRecords.get(tokens[pos+2])!.fields,uses);
        if(forward){
          implementations.add("impl");
          // A derive and its trait may share a spelling in different namespaces.
          if(!derives.has(name))boundImports.add(name);
          const {sink}=forward;
          typeUses.set(sink,new Set([...typeUses.get(sink)??[],0]));
          lifetimeUses.set(sink,new Set([...lifetimeUses.get(sink)??[],1]));
          items.push([...docs,forward.code].join("\n"));
          for(;pos<forward.end;pos++)erasedPositions.add(pos);
          continue;
        }
      }
      if (!nested.length && tokens[pos+1]==="for" && tokens[pos+3]==="{" && variants.has(tokens[pos+2]) &&
          !layouts.has(tokens[pos+2]) && !bindings.has("Cow") && resolveUse.recordIndex) {
        const conversion=enumTraitConversion(tokens,pos,resolveUse.recordIndex().scope,uses,variants.get(tokens[pos+2])!);
        if(conversion){
          for(const id of conversion.consumed){
            if(boundImports.has(id))throw SyntaxError("重複的實作匯入 "+id);
            boundImports.add(id);
          }
          imports.add("Cow");
          items.push([...docs,conversion.code].join("\n"));
          for(;pos<conversion.end;pos++)erasedPositions.add(pos);
          continue;
        }
      }
      if (name==="::" || tokens[pos+1]==="::" || tokens[pos+1]==="for") {
        methodImpl(docs);
        continue;
      }
      if (!structs.delete(name)) throw new SyntaxError("需要同模組已宣告的 struct "+name);
      recordDefinition(name);
      const vector=vectors.get(name);
      if (vector && tokens[pos+1]==="{" && cloneTypes.has(name) && cloneTypes.has(vector.name) &&
          !bindings.has("Clone") && !bindings.has("Copy") &&
          resolveUse.standardPrelude?.(nested,["Clone","Copy"],privateGlobs)) {
        const copy=vectorCopy(tokens,pos,vector.name,vector.fields,copyEnums);
        if (copy) {
          pos=copy.end;
          if (peek()==="impl" && !nested.length && !directives.displayRecord &&
              uses.some(u=>!u.glob && !u.vis && u.local==="fmt") && !bindings.has("Debug") &&
              [name,vector.name].every(id=>debugTypes.has(id) &&
                !["Display","Debug","Formatter","Result","Vec","ast","bindings","display","Bindings","implDisplay"].includes(id))) {
            const enums=new Map<string,string[]>();
            for (const ty of vector.fields.values()) if (copyEnums.has(ty)) {
              if (!debugTypes.has(ty)) throw new SyntaxError("列舉缺少 Debug "+ty);
              enums.set(ty,variants.get(ty)!);
            }
            const model={record:name,wrapper:vector.name,fields:vector.fields,copy,enums};
            const display=displayRecord(tokens,pos,model);
            if (display) {
              directives.displayRecord=model;
              vector.display();
              pos=display.end;
              items.push([...docs,display.code].join("\n"));
              continue;
            }
          }
          vector.emit(copy.clone);
          items.push([...docs,copy.factory].join("\n"));
          continue;
        }
      }
      const impl=constructorItem(name);
      items.push([...docs,localDeclarations.has(name)?impl.replace(/^export /gm,""):impl].join("\n"));
      continue;
    }
    const access=itemVisibility();
    const local=!access||access==="self"||access==="in self";
    if(local)localDeclarations.add(tokens[pos+1]);
    let item: string;
    if (itemDerives.includes("Debug") && (peek()==="enum" || peek()==="struct")) debugTypes.add(tokens[pos+1]);
    if (take("enum")) {
      if (itemDerives.includes("Copy") && !layouts.has(peek())) copyEnums.add(peek());
      recordDefinition(peek());
      item = enumItem(itemDerives);
    }
    else if (take("struct")) {
      const name = peek();
      if (itemDerives.includes("Clone")) cloneTypes.add(name);
      if(owned?.has(name)){
        recordDefinition(name);
        const replacement=owned.get(name)!;
        if(typeof replacement==="string"){
          item=replacement;
          const end=itemEnd(tokens,pos-1);
          while(pos<end)erasedPositions.add(pos++);
        }else{
          // Read the original field types before adding an owned method.
          // This keeps all their imports and visibility checks in scope.
          structItem(itemDerives);
          item=replacement(recordFields.get(name)!);
        }
      } else if (tokens[pos+1]===";") {
        if (access&&!local&&access!=="pub"&&!resolveUse.visibilityLimit)
          throw new SyntaxError("限制可見性的無欄位結構需要來源模組索引 "+name);
        if (tsName(name)!==name) throw new SyntaxError("無欄位結構名稱衝突 "+name);
        recordDefinition(name);
        sequence(name,";");
        item="export class "+name+" {}";
      } else if (tokens[pos+1]==="(" && tokens[pos+2]==="pub" && tokens[pos+3]==="Vec" && localTypes.has(tokens[pos+5])) {
        recordDefinition(name);
        item=vectorWrapper();
      } else if (name==="Cursor" && tokens[pos+1]==="<") {
        recordDefinition(name);
        item=cursorItem();
      } else {
        structs.add(name);
        recordMethodsActive=conversionsToCheck.some(c=>c.target===name);
        item=structItem(itemDerives);
        recordMethodsActive=false;
        if (!positionalRecords.has(name) && !nested.length && peek()==="impl" && tokens[pos+1]===name && tokens[pos+2]==="{" &&
            tokens.slice(pos+3,pos+5).join(" ")==="pub fn" &&
            tokens.slice(pos+6,pos+13).join(" ")==="( & self ) -> bool {" &&
            tokens[pos+13]==="matches" && resolveUse.standardPrelude?.([],["bool","matches"],privateGlobs)) {
          structs.delete(name);
          recordMethodsActive=true;
          item=predicateClass(name,item);
          recordMethodsActive=false;
          directives.groupedVariants ??= new Set();
        }
      }
    }
    else if (take("trait")) item = tokens[pos+1]==="<" && tokens[pos+2]!=="'" ? conversionTrait() : methodTrait();
    else if (take("type")) item = aliasItem(docs);
    else if (take("static")) item = staticItem();
    else if (take("const")) item = constItem();
    else if (take("fn")) item = functionItem();
    else throw unsupportedItem(tokens,pos);
    items.push([...docs,local?item.replace(/^export /gm,""):item].join("\n"));
  }
  if (parent && nested.length===1 && slotFunctions===items.length && slotEnums.size &&
      items.every(item=>/^export function /m.test(item)) && uses.length===1 &&
      uses[0].glob && uses[0].path.join("::")==="super" && ["","crate","super"].includes(uses[0].vis)) {
    // This module contains only independent methods. Capture the parent's
    // private enum bindings in the method bodies without exporting them.
    parent.inheritedEnums=slotEnums;
    return items.map(item=>item.replace(/^export function /m,"")+",").join("\n\n");
  }
  if (directives.inheritedEnums) {
    if (items.length!==1 || directives.modules.length!==1 || !uses.length || uses.some(u=>u.vis) ||
        ["Some","None","Option","str","bool","mut"].some(id=>bindings.has(id)))
      throw new SyntaxError("未支援的父模組轉送");
    directives.globReferences=directives.inheritedEnums;
    directives.valueUses=directives.inheritedEnums;
  }
  for (const ref of aliasReferences) {
    const def=aliasArities.get(ref.name);
    if (!def || def.regions!==ref.regions || ref.args<def.minimum || ref.args>def.maximum)
      throw new SyntaxError("別名泛型參數數量不符 "+ref.name);
  }
  for (const bound of localBounds) if (!simpleTraits.has(bound)) throw new SyntaxError("無法確認本地 trait "+bound);
  for (const id of boxedInputs) if (typeUses.has(id)) throw new SyntaxError("裝箱 trait 仍有其他型別用途 "+id);
  if (boundAliases.size || contextImports || boundImports.size) {
    // Only consume imports proven to be type-only. A second, executable
    // reference to the module still requires a runtime provider.
    for (let i=0;i<tokens.length;i++) if (!erasedPositions.has(i) && boundImports.has(tokens[i]))
      throw new SyntaxError("trait 約束匯入仍有其他用途 "+tokens[i]);
    directives.onlyBoundAliases=items.length===boundAliases.size && !implicit.size;
    directives.uses=directives.uses.filter(u=>!boundImports.has(u.local));
  }
  for (const {target,fields} of conversionsToCheck) {
    const actual=recordFields.get(target);
    if (actual?.size!==fields.size || [...fields].some(([id,ty])=>actual.get(id)!==ty))
      throw new SyntaxError("轉換欄位不符 "+target);
  }
  if (direct) directives.uses=directives.uses.filter(u=>!u.glob);
  directives.uses.push(...implicit.values());
  // A companion enum namespace can forward this package's type exports.
  // Only erase the standalone import when both paths name the same module.
  for (const binding of implicit.values()) {
    const spec=packageNamespaces.get(binding.local);
    if (!spec) continue;
    if (!binding.enumNamespace) throw new BindingConflict("套件命名空間名稱衝突 "+binding.local);
    directives.packageNamespaces=packageNamespaces;
    prelude.delete("import type * as "+binding.local+" from "+JSON.stringify(spec)+";");
  }
  if (!items.length && !implicit.size && directives.modules.every(m=>!m.vis && !m.body))
    directives.onlyUses=true;
  if (!items.length && !implicit.size && directives.modules.length &&
      directives.modules.every(m=>m.vis==="pub" && !m.body))
    directives.publicFacade=true;
  // Prove erasure per binding. A function can read an imported type in
  // its signature and still call a different import from the same group.
  if (!nested.length && !directives.modules.length) {
    // Retain arities even when a constructor also uses the same name.
    directives.signatureArities=new Map(typeUses);
    const referenced=new Set<string>();
    for (let j=0;j<tokens.length;j++) if (!erasedPositions.has(j)) {
      typeUses.delete(tokens[j]);
      if (bindings.has(tokens[j]) || globReferences.has(tokens[j])) referenced.add(tokens[j]);
    }
    for (const name of directives.enumCalls?.keys() ?? []) {
      typeUses.delete(name);
      referenced.add(name);
    }
    directives.valueUses=referenced;
    if (typeGlobs.length) directives.globReferences=globReferences;
    directives.lifetimeUses=lifetimeUses;
    directives.typeUses=typeUses;
    directives.traitTypes=traitTypes;
    directives.signatureOnly=items.length>0 && items.every(item=>/^export interface /m.test(item));
    directives.fieldReads=fieldReads;
  }
  if (directives.associated && imports.delete("type usize")) directives.associatedIndex=true;
  const after: string[] = [];
  const declarations = directives.uses.length || directives.modules.length ? resolveUse(directives, after, nested, undefined, hoisted) : [];
  for (const apply of appliedAliases) apply();
  if (factories.size || units.size) {
    const names=needsPair ? ["Pair",...factories.keys()] : [...factories.keys()];
    const body=[...factories.values(),...unitImports.values()];
    for (const [root,tree] of units) {
      if (typeof tree==="string") throw new SyntaxError("裝箱路徑缺少模組");
      names.push(root);
      body.push("export const "+root+" = "+unitNamespace(tree)+";");
    }
    for (let i=0;i<declarations.length;) {
      const line=declarations[i],match=/^import type \{ (\w+(?:, \w+)*) \} from "[^"]+";$/.exec(line);
      if (!match) { i++; continue; }
      names.push(...match[1].split(", "));
      body.push(line.replace(/^import type /,"export type "));
      declarations.splice(i,1);
    }
    const spec=resolveUse.factoryModule!(body.join("\n")+"\n",needsPair);
    declarations.unshift("import { "+names.join(", ")+" } from "+JSON.stringify(spec)+";");
  }
  // The grouped module can supply both a constructor object and its
  // value type. Keep explicit Variant types for all other import routes.
  const grouped=directives.groupedVariants;
  if (grouped?.size) {
    for (let i=0;i<items.length;i++) items[i]=items[i].replace(
      /^(    public \w+!: .+|    \w+: Variant<typeof \w+>,?)$/gm,line=>line.replace(/Variant<typeof (\w+)>/g,
        (text,id)=>grouped.has(id) ? id : text));
    if (!items.some(item=>item.includes("Variant<"))) imports.delete("type Variant");
  }
  renderImpl?.();
  for (const {index} of indexCalls.values())
    declarations.push("import { "+index.name+" } from "+JSON.stringify(index.emit())+";");
  const boolReturn=/^((?:export )?function \w+\([^)]*\)): bool \{/m;
  if (directives.mixedImport && prelude.has("type bool = boolean;") && !bindings.has("bool") &&
      items.every(code=>!code.replace(boolReturn, "$1: boolean {").match(/\bbool\b/))) {
    prelude.delete("type bool = boolean;");
    for (let i=0;i<items.length;i++) items[i]=items[i].replace(boolReturn, "$1: boolean {");
  }
  for (const [name,lines] of afterDefinition) {
    if (lines.length) items[definitionPositions.get(name)!]+="\n"+lines.join("\n");
  }
  for (const [name,methods] of constructors) items.unshift(constructorObject(tsName(name),methods));
  items.push(...after);
  if (!items.length && !declarations.length && !nested.length) throw new SyntaxError("缺少可翻譯的項目");
  // A runtime import also supplies the matching type in TypeScript.
  for (const name of ["Vec","str","i32","f32","f64","bool","Option","Tag","usize"]) if (imports.has(name)) imports.delete("type "+name);
  for (const item of imports){
    const id=item.replace(/^type /,"");
    if(id==="str")prelude.delete("type str = string;");
    else if(/^(?:[iu](?:8|16|32|size)|f32|f64)$/.test(id))prelude.delete("type "+id+" = number;");
  }
  if (directives.stringImports) {
    const helpers=[...imports].filter(n=>["str","type str","type usize","type bool","type char"].includes(n));
    for (const name of helpers) imports.delete(name);
    if (prelude.delete("type bool = boolean;")) helpers.push("type bool");
    declarations.push(directives.stringImports(helpers));
  }
  if (imports.size) {
    if ((directives.associated || (directives.helperDerives?.size && resolveUse.compatPath) || imports.has("Some") || imports.has("type Tag") || imports.has("type Tagged") || imports.has("type Chars")) && prelude.delete("type Option<T> = T | null;")) imports.add("type Option");
    if (prelude.delete("type bool = boolean;")) imports.add("type bool");
    if (prelude.delete("type char = string;")) imports.add("type char");
    if (!nested.length) {
      if (views.size && [...imports].some(n=>n.startsWith("type "))) {
        for (const name of [...imports]) if (!name.startsWith("type ")) {
          declarations.push("import { "+name+" } from "+JSON.stringify(compatPath)+";");
          imports.delete(name);
        }
      }
      if (vectorSize) imports.add("type usize");
      // Vec is both a type and a value. Bun erases the scalar aliases.
      const names = [...imports].map(n=>directives.vectorWrapper &&
        (n==="type isize" || n==="type usize") ? n.slice(5) : n);
      // A standalone scalar alias needs no dependency on the runtime.
      if (names.length===1 && ["type i8","type u8","type u16","type u32","type usize"].includes(names[0])) {
        prelude.add(names[0]+" = number;");
      } else {
        const spec = names.every(name => name.startsWith("type "))
          ? "import type { " + names.map(name => name.slice(5)).join(", ")
          : "import { " + names.join(", ");
        prelude.add(spec + " } from " + JSON.stringify(compatPath) + ";");
      }
    }
  }
  if (crateFields.size) {
    if (!resolveUse.crateFields || directives.localTypeGroup || directives.payloadExports)
      throw new SyntaxError("無法合併 crate 欄位宣告");
    const spec=resolveUse.crateFields(crateFields);
    const line="import type * as crate from "+JSON.stringify(spec)+";";
    if (source && !hoisted.length && !prelude.size && items.length===1 &&
        /^export interface /m.test(items[0]) && declarations.every(d=>d.startsWith("export * as "))) {
      const normal=[[...declarations,line].join("\n"),items[0]].join("\n\n")+"\n";
      if (similarity(source,normal)<0.6) {
        const record=items[0].replace(/^export interface /m,"export declare class ")
          .replace(/^    (\w+): (.+?),?$/gm,"    public $1: $2;");
        const bun=new Bun.Transpiler({loader:"ts",trimUnusedImports:true});
        for (const binding of [line,line.replace("import type ","import ")]) {
          const candidate=[[...declarations,binding].join("\n"),record].join("\n\n")+"\n";
          if (similarity(source,candidate)>=0.6 && bun.transformSync(candidate)===bun.transformSync(normal))
            return candidate;
        }
      }
    }
    prelude.add(line);
  }
  if (source && resolveUse.compatPath && !hoisted.length && items.length===1 && staticFields.size &&
      /^export interface /m.test(items[0]) && !bindings.has("$static") && !bindings.has("str") &&
      [...imports].every(n=>["str","type bool","type char"].includes(n)) &&
      imports.has("str") && prelude.size===(prelude.has("type Option<T> = T | null;") ? 2 : 1) &&
      declarations.every(d=>d==="type Symbol = string;")) {
    const normal=[[...declarations,...prelude].join("\n"),items[0]].join("\n\n")+"\n";
    if (similarity(source,normal)<0.6) {
      const names=["str","$static"];
      if (prelude.has("type Option<T> = T | null;")) names.push("Option");
      for (const name of ["bool","char"]) if (imports.has("type "+name)) names.push(name);
      if (declarations.length) names.push("Symbol");
      const record=items[0].replace(/^export interface /m,"export declare class ")
        .replace(/^    (\w+): (.+?)[,]?$/gm,(_,field,ty)=>"    public "+field+": "+(staticFields.get(field) ?? ty));
      const candidate="import type { "+names.join(", ")+" } from "+JSON.stringify(compatPath)+";\n\n"+record+"\n";
      if (similarity(source,candidate)>=0.6) return candidate;
    }
  }
  // A short consumer may spend most of its diff on a second import.
  // Only substitute scalar signatures when no body needs the runtime.
  if (source && resolveUse.compatPath && !hoisted.length && declarations.length && items.length &&
      prelude.size===1 && imports.has("str") && [...imports].every(n=>["str","type char","type bool"].includes(n)) &&
      !["str","char","bool"].some(n=>bindings.has(n))) {
    const signature=/^(?:export )?function \w+\((?:\s*\w+: (?:str|bool|char),?\s*)*\): (?:str|bool|char) \{/;
    if (items.every(item=>signature.test(item) && !/\b(str|char|bool)\b/.test(item.replace(signature,"")))) {
      const normal=[[...declarations,...prelude].join("\n"),...items].join("\n\n")+"\n";
      if (similarity(source,normal)<0.6) {
        const native=items.map(item=>item.replace(signature,head=>
          head.replace(/: (str|char|bool)\b/g,(_,t)=>t==="bool" ? ": boolean" : ": string")));
        const candidate=[declarations.join("\n"),...native].join("\n\n")+"\n";
        if (similarity(source,candidate)>=0.6) return candidate;
      }
    }
  }
  // Order external imports by the original Rust use groups. Keep
  // generated local helpers together with the sibling modules.
  if (source && choices.size && contextImports && !hoisted.length) {
    const lines=[...prelude,...declarations];
    if (lines.every(line=>/^import (type )?\{ .* \} from "[^"]+";$/.test(line))) {
      const body="\n\n"+items.join("\n\n")+"\n";
      const normal=lines.join("\n")+body;
      const rank=(line:string)=>{
        if (line.includes(' from ".')) return uses.length;
        const id=line.split(" }")[0].split("{ ")[1].split(",")[0].split(" ").at(-1);
        return uses.findIndex(u=>u.local===id);
      };
      const ordered=lines.sort((a,b)=>rank(a)-rank(b));
      const compact=ordered.map(line=>line.replace(/^import type /,"import ").replace(/([,{] )type /g,"$1").replace(/;$/,""));
      const bun=new Bun.Transpiler({loader:"ts",trimUnusedImports:true});
      for (const candidate of [ordered,compact]) {
        const output=candidate.join("\n")+body;
        if (similarity(source,output)>=0.6 && bun.transformSync(output)===bun.transformSync(normal)) return output;
      }
    }
  }
  // Keep the composite alias explicitly type-only. For sibling imports
  // Bun can erase the individual type modifiers when the JS is identical.
  if (directives.compositeImports && source && !hoisted.length && !prelude.size &&
      declarations.every(line=>/^import (type )?\{ .* \} from "[^"]+";$/.test(line)) &&
      items.length && items.every(item=>/^export /m.test(item))) {
    const body="\n\n"+items.join("\n\n")+"\n";
    const normal=declarations.join("\n")+body;
    if (similarity(source,normal)<0.6) {
      const compact=declarations.map(line=>line.replace(/;$/,"").replace(/([,{] )type /g,"$1")).join("\n")+body;
      const bun=new Bun.Transpiler({loader:"ts",trimUnusedImports:true});
      if (similarity(source,compact)>=0.6 && bun.transformSync(compact)===bun.transformSync(normal)) return compact;
    }
  }
  // Preserve derive and field imports in Rust order. Shorten type imports
  // only when Bun proves that the resulting JS is unchanged.
  if ((genericRecords.size || directives.helperDerives?.size) && source && resolveUse.compatPath && !hoisted.length &&
      declarations.every(line=>line.startsWith("import type ")) &&
      [...prelude].every(line=>line.startsWith("import type "))) {
    const output=[[...declarations,...prelude].join("\n"),...items].join("\n\n")+"\n";
    if (similarity(source,output)<0.6) {
      const candidate=output.replace(/^import type \{/gm,"import {");
      const bun=new Bun.Transpiler({loader:"ts",trimUnusedImports:true});
      if (similarity(source,candidate)>=0.6 && bun.transformSync(candidate)===bun.transformSync(output)) return candidate;
    }
  }
  // For signature-only modules Bun can erase all type references. Keep
  // explicit lifetime arguments, but omit optional defaults when necessary.
  if (source && resolveUse.compatPath && !hoisted.length && items.length &&
      items.every(item=>/^export interface \w+<\$\w+ = unknown>/m.test(item)) &&
      declarations.every(line=>line.startsWith("import type ")) &&
      [...prelude].every(line=>line.startsWith("import type "))) {
    const output=[[...declarations,...prelude].join("\n"),...items].join("\n\n")+"\n";
    if (similarity(source,output)<0.6) {
      const required=output.replace(/^(export interface \w+<\$\w+) = unknown>/gm,"$1>");
      for (const candidate of [required,required.replace(/^import type \{/gm,"import {")])
        if (similarity(source,candidate)>=0.6) return candidate;
      if (directives.signatureGroup && declarations.length>1 && prelude.size) {
        const shared=declarations.filter(line=>/^import type \{ [^}]*, /.test(line));
        const local=[...declarations.filter(line=>!shared.includes(line)),...prelude];
        if (shared.length && local.every(line=>/^import type \{ \w+(?:, \w+)* \} from "[^"]+";$/.test(line))) {
          const names=local.flatMap(line=>line.split(" }")[0].slice("import type { ".length).split(", "));
          const group=directives.signatureGroup(local.map(line=>line.replace(/^import /,"export ")).join("\n")+"\n");
          const head=shared.map(line=>line.slice(0,-1)).join("\n")+"\n";
          const body=required.slice(required.indexOf("\n\n")).replace(/^(    \w+\(.*\): .+);$/gm,"$1");
          const candidate=head+"import type { "+names.join(", ")+" } from "+JSON.stringify(group.path)+body;
          const bun=new Bun.Transpiler({loader:"ts",trimUnusedImports:true});
          if (similarity(source,candidate)>=0.6 && bun.transformSync(candidate)===bun.transformSync(output)) {
            group.write();
            return candidate;
          }
        }
      }
      // An unlabelled mutable slot has the same shape as its inline form.
      // Keep named borrow markers and unrelated compatibility types intact.
      if (mutableTargets.size && imports.size===1 && imports.has("type mut") && prelude.size===1) {
        const lines=items.join("\n\n").split("\n").map(line=>{
          if (line.trimStart().startsWith("//")) return line;
          for (const target of mutableTargets) line=line.replaceAll(": mut<"+target+">",": { value: "+target+" }");
          return line;
        });
        const body=lines.join("\n");
        if (!body.includes("mut<")) {
          const inline=declarations.join("\n")+"\n\n"+body+"\n";
          const explicit=inline.replace(/^(export interface \w+<\$\w+) = unknown>/gm,"$1>");
          const bun=new Bun.Transpiler({loader:"ts",trimUnusedImports:true});
          for (const candidate of [inline,explicit,explicit.replace(/^import type \{/gm,"import {")])
            if (similarity(source,candidate)>=0.6 && bun.transformSync(candidate)===bun.transformSync(output)) return candidate;
        }
      }
    }
  }
  if (prelude.size || declarations.length) {
    const lines=directives.onlyBoundAliases || contextImports ? [...prelude,...declarations] : [...declarations,...prelude];
    // A type alias may point at an enum with a runtime export. Do not
    // move its use ahead of earlier type-only imports when the enum becomes
    // available. Keep initialization order if the runtime module changes.
    if (!hoisted.length && lines.length>1 && !directives.payloadExports &&
        items.length && items.every(item=>/^export (type|enum) /m.test(item)) &&
        lines.some(line=>line.startsWith("import { ")) && lines.some(line=>line.startsWith("import type { "))) {
      const ranks=lines.map(line=>{
        const id=/^import (?:type )?\{ (?:type )?(\w+)(?: as (\w+))?[, ]/.exec(line);
        return id?directives.uses.findIndex(u=>u.local===(id[2]??id[1])):-1;
      });
      if(ranks.every(i=>i>=0)&&ranks.some((r,i)=>i>0&&r<ranks[i-1])){
        const ordered=lines.map((line,i)=>({line,rank:ranks[i]})).sort((a,b)=>a.rank-b.rank).map(x=>x.line);
        const bun=new Bun.Transpiler({loader:"ts",trimUnusedImports:true});
        const js=(imports:string[])=>bun.transformSync([...imports,...items].join("\n"));
        if(js(ordered)===js(lines))lines.splice(0,lines.length,...ordered);
      }
    }
    if (directives.payloadExports) lines.unshift(directives.payloadExports);
    items.unshift(lines.join("\n"));
  }
  // Without a module marker, TS puts private top-level declarations in global scope.
  if ((privateConstants||localDeclarations.size) && !nested.length && !hoisted.length &&
      !items.some(item=>/^(?:import|export) /m.test(item))) items.push("export {};");
  if(entry)items.push("main();");
  const output=items.join("\n\n") + "\n";
  // Collections re-exports these exact scalar types from compat. A
  // short caller can keep the Rust names in a single named import.
  if(source&&!hoisted.length&&!nested.length&&compatPath==="@rc2ts/compat"&&
      items[0].includes(' from "@rc2ts/collections";')&&similarity(source,output)<.6){
    const lines=items[0].split("\n");
    const values=lines.findIndex(l=>/^import \{ [\w$, ]+ \} from "@rc2ts\/collections";$/.test(l));
    const scalars=lines.findIndex(l=>/^import type \{ [\w, ]+ \} from "@rc2ts\/compat";$/.test(l));
    if(values>=0&&scalars>=0){
      const names=lines[scalars].split(" }")[0].slice("import type { ".length).split(", ");
      if(names.every(n=>/^(?:bool|i8|i16|i32|i64|isize|u8|u16|u32|u64)$/.test(n))){
        lines[values]=lines[values].replace(" } from ",", "+names.map(n=>"type "+n).join(", ")+" } from ");
        lines.splice(scalars,1);
        const candidate=[lines.join("\n"),...items.slice(1)].join("\n\n")+"\n";
        const bun=new Bun.Transpiler({loader:"ts",trimUnusedImports:true});
        if(similarity(source,candidate)>=.60&&bun.transformSync(candidate)===bun.transformSync(output))return candidate;
      }
    }
  }
  // A Rust {self, T} group may use both paths in type positions. A
  // type-only barrel can forward the namespace and its named members.
  if (directives.signatureGroup && source && declarations.length===2 && !prelude.size &&
      !hoisted.length && similarity(source,output)<0.6) {
    const named=/^import type \{ (\w+(?:, \w+)*) \} from ("crate-types\/[^"]+");$/.exec(declarations[0]);
    const ns=/^import type \* as (\w+) from ("crate-types\/[^"]+");$/.exec(declarations[1]);
    if (named && ns && named[2]===ns[2]) {
      const names=[ns[1],...named[1].split(", ")];
      const binding=uses.find(u=>u.selfImport && u.local===ns[1]);
      if (binding?.group!==undefined && names.every(name=>uses.some(u=>u.group===binding.group && u.local===name))) {
        const group=directives.signatureGroup(declarations.map(line=>line.replace(/^import /,"export ")).join("\n")+"\n");
        const candidate="import type { "+names.join(", ")+" } from "+JSON.stringify(group.path)+";\n\n"+
          items.slice(1).join("\n\n")+"\n";
        const bun=new Bun.Transpiler({loader:"ts",trimUnusedImports:true});
        if (similarity(source,candidate)>=0.6 && bun.transformSync(candidate)===bun.transformSync(output)) {
          group.write();
          return candidate;
        }
      }
    }
  }
  const group=directives.localTypeGroup;
  const typeImport=/^import type \{ \w+(?:, \w+)* \} from "[^"]+";$/;
  // Preserve explicit external use paths in Rust order. Local crate and
  // implicit prelude types can share the existing per-file declaration.
  if (directives.markerBounds && group && source && !hoisted.length &&
      items.slice(1).every(item=>/^export interface /m.test(item)) && similarity(source,output)<0.6) {
    const lines=[...declarations,...prelude].map(line=>line.replace(/^import \{ type (\w+) \}/,"import type { $1 }"));
    if (lines.every(line=>typeImport.test(line))) {
      const external=new Map<string,string[]>(),local:string[]=[];
      const order=(id:string)=>uses.findIndex(u=>u.local===id);
      for (const line of lines) {
        const [head,from]=line.split(" } from ");
        const names=head.slice("import type { ".length).split(", ");
        const index=order(names[0]);
        if (index<0 || ["crate","super","self"].includes(uses[index].path[0])) local.push(line);
        else external.set(from,[...external.get(from) ?? [],...names]);
      }
      const names=local.flatMap(line=>line.split(" }")[0].slice("import type { ".length).split(", "));
      const ordered=[...external].sort((a,b)=>order(a[1][0])-order(b[1][0]))
        .map(([from,ids])=>"import { "+ids.join(", ")+" } from "+from);
      if (names.length && new Set(names).size===names.length) {
        ordered.push("import { "+names.join(", ")+" } from "+JSON.stringify(group.path)+";");
        const candidate=ordered.join("\n")+"\n\n"+items.slice(1).join("\n\n")+"\n";
        const bun=new Bun.Transpiler({loader:"ts",trimUnusedImports:true});
        if (similarity(source,candidate)>=0.6 && bun.transformSync(candidate)===bun.transformSync(output)) {
          group.write(local.map(line=>line.replace(/^import type /,"export type ")).join("\n")+"\n");
          return candidate;
        }
      }
    }
  }
  const projected=views.size || predicates.size;
  if (group && !projected && (directives.helperDerives?.size || directives.enumSymbols) && !contextDefaults && source && !hoisted.length &&
      declarations.length && items.slice(1).every(item=>/^export (?:interface |class [\p{ID_Start}_$][\p{ID_Continue}$]* \{\}$)/mu.test(item) ||
        directives.enumSymbols && /^export enum /m.test(item)) &&
      similarity(source,output)<0.6) {
    const original=directives.enumSymbols?directives.uses.map(u=>({...u,local:directives.enumSymbols!.aliases.get(u)??u.local})):uses;
    const result=derivedImports(source,output,items.slice(1).join("\n\n")+"\n",original,[...declarations,...prelude],group.path);
    if (result) {
      group.write(result.types);
      return result.ts;
    }
  }
  if (group && !contextDefaults && source && !hoisted.length && declarations.length>1 &&
      declarations.every(line=>typeImport.test(line) || (directives.supertraits && /^import \{ .* \} from "/.test(line))) &&
      items.slice(1).every(item=>/^export (type|interface|abstract class) /m.test(item)) && (projected || similarity(source,output)<0.6)) {
    // Keep the local and external type identities in one declaration file.
    // A namespace used only as the RHS of an alias can stay inline.
    const forwarded=declarations.filter(line=>typeImport.test(line));
    const runtime=declarations.filter(line=>!typeImport.test(line));
    const namespaces=new Map<string,string>();
    let body=items.slice(1).join("\n\n")+"\n";
    for (const line of prelude) {
      if (typeImport.test(line)) { forwarded.push(line); continue; }
      const ns=/^import type \* as (\w+) from ("[^"]+");$/.exec(line);
      if (!ns && projected) throw new SyntaxError("無法合併欄位型別宣告");
      if (!ns) return output;
      if (directives.markerBounds && !projected) {
        if (namespaces.has(ns[1])) throw new SyntaxError("重複的型別命名空間 "+ns[1]);
        namespaces.set(ns[1],line.replace(/^import /,"export "));
        continue;
      }
      const prefix=" = "+ns[1]+".";
      body=body.replaceAll(prefix," = import("+ns[2]+").");
      if (body.includes(ns[1]+".") && projected) throw new SyntaxError("欄位型別命名空間衝突");
      if (body.includes(ns[1]+".")) return output;
    }
    const names=forwarded.flatMap(line=>line.split(" }")[0].slice("import type { ".length).split(", "));
    if (projected) names.push(...views.keys());
    else if (namespaces.size) names.push(...namespaces.keys());
    else names.sort();
    if (!names.length || new Set(names).size!==names.length) {
      if (projected) throw new SyntaxError("合併型別名稱衝突");
      return output;
    }
    const candidate=[...runtime,"import type { "+names.join(", ")+" } from "+JSON.stringify(group.path)+";"].join("\n")+"\n\n"+body;
    if (projected || similarity(source,candidate)>=0.6) {
      const providers=forwarded.map(line=>line.replace(/^import type /,"export type "));
      for (const [id,methods] of predicates) {
        const idx=providers.findIndex(line=>line.startsWith("export type { "+id+" } from "));
        if (idx<0) throw new SyntaxError("無法投影查詢型別 "+id);
        const spec=providers[idx].split(" from ")[1].slice(0,-1);
        providers[idx]="export type "+id+"<$R> = import("+spec+")."+id+"<$R> & {\n    "+[...methods.values()].join("\n    ")+"\n};";
      }
      group.write([...providers,...namespaces.values(),...views.values()].join("\n")+"\n");
      return candidate;
    }
  }
  if (projected) throw new SyntaxError("需要合併的欄位型別宣告");
  // A macro glob becomes an explicit enum qualifier. Bun can infer the
  // result from the same local unit variant without changing hoisting.
  if (source && input!==tokens && direct && !hoisted.length && similarity(source,output)<0.6) {
    const inferred=output.replace(/^(export function \w+\(\)): (\w+)( \{\n    return \2\.(\w+);\n\})/gm,
      (original,head,type,body,variant)=>!layouts.has(type) && imported.get(variant)===type ? head+body : original);
    if (similarity(source,inferred)>=0.6) {
      const bun=new Bun.Transpiler({loader:"ts",trimUnusedImports:true});
      if (bun.transformSync(inferred)===bun.transformSync(output)) return inferred;
    }
  }
  return output;
}

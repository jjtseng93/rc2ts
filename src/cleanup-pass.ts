// Passes that match statements and a terminator in the same basic block.
// Preserve both mutation sites and the conditional CFG invalidation.
import {checkedGraph,renderPass,unitPass} from "./index-pass";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {distinct} from "./expansion-bridge";
import {cleanupInputs} from "./cleanup-inputs";
import {substitute} from "./visitor-walker";

export function cleanupPass(tokens:Row,get:()=>RecordIndex){
  if(!tokens.includes("match")||!tokens.includes("iter_mut")||!tokens.includes("impl")||!tokens.includes("@"))return;
  const pass=unitPass(tokens,get);
  if(!pass)return;
  const {a,impl}=pass;
  a.context=impl.run.params[0].name;
  if(!shape(impl.run.body!,`let mut @changed=false;
    for @block in @body.@field.@borrow().iter_mut(){
      for @stmt in @block.@items.iter_mut(){
        match @stmt.@kind{
          @actions::@one(..)|@actions::@assign((_,@rvalue::@reference(_,@borrowKind::@fake(_),_)))|
          @actions::@two(..)|@actions::@hint{..}=>{@stmt.@nop(true)}
          @actions::@coverage(ref @value)if @value.@removed()=>{@stmt.@nop(true)}
          @actions::@assign((_,@rvalue::@cast(ref mut @ck @@ @castKind::@conversion(
              @coercion::@first|@coercion::@second,_,),..,),))=>{*@ck=@castKind::@replace;}
          _=>(),
        }
      }
      let @term=&mut @block.@header;
      match @term.@kind{
        @choices::@left{@real,..}|@choices::@right{@real,..}=>{
          @changed=true;@term.@kind=@choices::@goto(@real);
        }
        _=>{}
      }
    }
    if @changed{@body.@field.@invalidate();}
    @body.@annotations.@raw.clear();
    for @decl in &mut @body.@locals{@decl.@user=None;}`,a))return;
  distinct([a.context,a.body,a.changed,a.block,a.stmt,a.kind,a.ck,a.term,a.real,a.decl,
    a.actions,a.rvalue,a.castKind,a.borrowKind,a.coercion,a.choices,"matches","None","v","k","tag"]);
  const view=checkedGraph(pass,[a.coercion]);
  cleanupInputs(pass,view);
  const code=(s:string)=>substitute(s,a);
  return renderPass(pass,view,
    "@bodyType, @receiver, @coercion, @policy, @actions, @choices, None, matches, @castKind, @borrowKind",
    before=>[code(`    @run(@context: @receiver<$@life>, @body: @bodyType<$@life>) {`),
      ...before(a.changed).map(t=>"        "+t),
      code(`        let @changed = false;
        for (let @block of @body.@field.@borrow()) {
            for (let @stmt of @block.@items.iter_mut()) {
                let @kind = @stmt.@kind, { tag } = @kind;
                let v = "@assign" in @kind && @kind.@assign.second;
                if (tag === @actions.@one ||
                    v && "@reference" in v && v.@reference[1].tag === @borrowKind.@fake ||
                    tag === @actions.@two ||
                    tag === @actions.@hint) {
                    @stmt.@nop(true);
                } else if ("@coverage" in @kind && @kind.@coverage.@removed()) {
                    @stmt.@nop(true);
                } else if (v && "@cast" in v) {
                    const @ck = v.@cast.first;
                    if (matches(@ck, @castKind.@conversion, 0, @coercion.@first, @coercion.@second)) {`),
      ...before(a.replace).map(t=>"                        "+t),
      code(`                        v.@cast.first = { tag: @castKind.@replace };
                    }
                }
            }`),
      ...before(a.term).map(t=>"            "+t),
      code(`            let @term = @block.@header;
            let k = @term.@kind;
            if (k.tag === @choices.@left || k.tag === @choices.@right) {
                let { @real } = k;
                @changed = true;
                @term.@kind = @choices.@goto(@real);
            }
        }
        if (@changed) {
            @body.@field.@invalidate();
        }
        @body.@annotations.@raw.clear();
        for (let @decl of @body.@locals) {
            @decl.@user = None;
        }
    }`)].join("\n"));
}

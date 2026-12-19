import {implMethods} from "./fragment";
import {methods,functions,projection,select,upstream,writeFragments} from "./projection";

// The host supplies Debug representations for the supported operand ABI.
// The upstream MIR writer controls block layout and all successor labels.
export async function mirPrettyFragment(input?:string){
  const file="rustc_middle/src/mir/pretty",t=await upstream(file,input);
  const source=[select(t,'use crate::mir::*;','const INDENT:&str="    ";pub(crate) const ALIGN:usize=40;').join(" ")];
  const out=[
    'import { BasicBlock, Body, Formatter, write, writeln, format, debug, operand, place, fmt_assert_args, Base, UnwindAction, assert_eq, start_location, comment, Writer, TyCtxt, ScopeTree, SourceScope, PrettyPrintMirOptions, RETURN_PLACE, OUTERMOST_SOURCE_SCOPE, write_mir_sig } from "../../../../src/mir-pretty";',
    "",'const INDENT = "    ";','const ALIGN = 40;',""
  ];
  out.push("export class MirWriter extends Writer {");
  const first=implMethods(t,"MirWriter","write_mir_fn");
  methods(first,source,out)("write_mir_fn","(body: Body, w: Formatter)",[
    "write_mir_intro(self.tcx,body,w,self.options)?;for block in body.basic_blocks.indices(){",
    'self.write_basic_block(block,body,w)?;if block.index()+1 != body.basic_blocks.len(){writeln!(w)?;} }writeln!(w,"}}")?;'
  ],`write_mir_intro(self.tcx, body, w, self.options);
for (let block of body.basic_blocks.indices()) {
    self.write_basic_block(block, body, w);
    if (block + 1 !== body.basic_blocks.len()) writeln(w);
}
writeln(w, "}}");`);

  methods(implMethods(t,"MirWriter","write_basic_block"),source,out)("write_basic_block","(block: BasicBlock, body: Body, w: Formatter)",[
    'let data=&body[block];let cleanup_text=if data.is_cleanup{" (cleanup)"}else{""};writeln!(w,"{INDENT}{block:?}{cleanup_text}: {{")?;',
    'let mut current_location=block.start_location();for statement in &data.statements{',
    'let indented_body=format!("{INDENT}{INDENT}{statement:?};");',
    'if self.options.include_extra_comments{writeln!(w,"{:A$} // {}{}",indented_body,if self.tcx.sess.verbose_internals(){format!("{current_location:?}: ")}else{String::new()},comment(self.tcx,statement.source_info),A=ALIGN,)?;}else{writeln!(w,"{indented_body}")?;}',
    'current_location.statement_index+=1;}',
    'let indented_terminator=format!("{0}{0}{1:?};",INDENT,data.terminator.kind);',
    'if self.options.include_extra_comments{writeln!(w,"{:A$} // {}{}",indented_terminator,if self.tcx.sess.verbose_internals(){format!("{current_location:?}: ")}else{String::new()},comment(self.tcx,data.terminator.source_info),A=ALIGN,)?;}else{writeln!(w,"{indented_terminator}")?;}',
    'writeln!(w,"{INDENT}}}")'
  ],`let data = body.basic_blocks.get(block);
let cleanup_text = data.is_cleanup ? " (cleanup)" : "";
writeln(w, "{INDENT}{block:?}{cleanup_text}: {{", INDENT, "bb" + block, cleanup_text);
let current_location = start_location(block);
for (let statement of data.statements) {
    let indented_body = format("{INDENT}{INDENT}{statement:?};", INDENT, INDENT, debug(statement));
    if (self.options.include_extra_comments) {
        writeln(w, "{:A$} // {}{}", indented_body,
            self.tcx.sess.verbose_internals() ? format("{current_location:?}: ", current_location) : "",
            comment(self.tcx, statement.source_info), ALIGN);
    } else {
        writeln(w, "{indented_body}", indented_body);
    }
    current_location.statement_index += 1;
}
let indented_terminator = format("{0}{0}{1:?};", INDENT, INDENT, new TerminatorKind(data.terminator.kind).fmt());
if (self.options.include_extra_comments) {
    writeln(w, "{:A$} // {}{}", indented_terminator,
        self.tcx.sess.verbose_internals() ? format("{current_location:?}: ", current_location) : "",
        comment(self.tcx, data.terminator.source_info), ALIGN);
} else {
    writeln(w, "{indented_terminator}", indented_terminator);
}
writeln(w, "{INDENT}}}", INDENT);`);
  out.push("}","");
  functions(t,source,out)("write_scope_tree","(tcx: TyCtxt, body: Body, scope_tree: ScopeTree, w: Formatter, parent: SourceScope, depth: number, options: PrettyPrintMirOptions)",[
    `let indent=depth*INDENT.len();for var_debug_info in &body.var_debug_info{if var_debug_info.source_info.scope!=parent{continue;}
     let indented_debug_info=format!("{0:1$}debug {2:?};",INDENT,indent,var_debug_info);
     if options.include_extra_comments{writeln!(w,"{0:1$} // in {2}",indented_debug_info,ALIGN,comment(tcx,var_debug_info.source_info),)?;}else{writeln!(w,"{indented_debug_info}")?;} }`,
    "for(local,local_decl) in body.local_decls.iter_enumerated(){",
    `if local_decl.source_info.scope!=parent{continue;}
      let mut_str=local_decl.mutability.prefix_str();
      let mut indented_decl=ty::print::with_no_trimmed_paths!(format!("{0:1$}let {2}{3:?}: {4}",INDENT,indent,mut_str,local,local_decl.ty));`,
    `indented_decl.push(';');let local_name=if local==RETURN_PLACE{" return place"}else{""};
      if options.include_extra_comments{writeln!(w,"{0:1$} //{2} in {3}",indented_decl,ALIGN,local_name,comment(tcx,local_decl.source_info),)?;}else{writeln!(w,"{indented_decl}",)?;}
     }
     let Some(children)=scope_tree.get(&parent)else{return Ok(());};for &child in children{
      let child_data=&body.source_scopes[child];assert_eq!(child_data.parent_scope,Some(parent));`,
    'let indented_header=format!("{0:1$}scope {2}{3} {{","",indent,child.index(),special);',
    'writeln!(w,"{indented_header}")?;',
    'write_scope_tree(tcx,body,scope_tree,w,child,depth+1,options)?;writeln!(w,"{0:1$}}}","",depth*INDENT.len())?;}'
  ],`let indent = depth * INDENT.length;
for (let var_debug_info of body.var_debug_info) {
    if (var_debug_info.source_info.scope !== parent) continue;
    let indented_debug_info = format("{0:1$}debug {2:?};", INDENT, indent, var_debug_info);
    if (options.include_extra_comments) {
        writeln(w, "{0:1$} // in {2}", indented_debug_info, ALIGN, comment(tcx, var_debug_info.source_info));
    } else {
        writeln(w, "{indented_debug_info}", indented_debug_info);
    }
}
for (let [local, local_decl] of body.local_decls.entries()) {
    if (local_decl.source_info.scope !== parent) continue;
    let mut_str = local_decl.mutability.prefix_str();
    let indented_decl = format("{0:1$}let {2}{3:?}: {4}", INDENT, indent, mut_str, "_" + local, local_decl.ty);
    indented_decl += ";";
    let local_name = local === RETURN_PLACE ? " return place" : "";
    if (options.include_extra_comments) {
        writeln(w, "{0:1$} //{2} in {3}", indented_decl, ALIGN, local_name, comment(tcx, local_decl.source_info));
    } else {
        writeln(w, "{indented_decl}", indented_decl);
    }
}
let children = scope_tree.get(parent);
if (!children) return;
for (let child of children) {
    let child_data = body.source_scopes[child];
    assert_eq(child_data.parent_scope, parent);
    let indented_header = format("{0:1$}scope {2}{3} {{", "", indent, child, "");
    writeln(w, "{indented_header}", indented_header);
    write_scope_tree(tcx, body, scope_tree, w, child, depth + 1, options);
    writeln(w, "{0:1$}}}", "", depth * INDENT.length);
}`);

  functions(t,source,out)("write_mir_intro","(tcx: TyCtxt, body: Body, w: Formatter, options: PrettyPrintMirOptions)",[
    'write_mir_sig(tcx,body,w)?;writeln!(w,"{{")?;',
    `let mut scope_tree:FxHashMap<SourceScope,Vec<SourceScope>>=Default::default();
      for(index,scope_data) in body.source_scopes.iter_enumerated(){
       if let Some(parent)=scope_data.parent_scope{scope_tree.entry(parent).or_default().push(index);}
       else{assert_eq!(index,OUTERMOST_SOURCE_SCOPE);}
      }
      write_scope_tree(tcx,body,&scope_tree,w,OUTERMOST_SOURCE_SCOPE,1,options)?;writeln!(w)?;`
  ],`write_mir_sig(tcx, body, w);
writeln(w, "{{");
let scope_tree = new ScopeTree();
for (let [index, scope_data] of body.source_scopes.entries()) {
    let parent = scope_data.parent_scope;
    if (parent !== null) {
        scope_tree.entry(parent).or_default().push(index);
    } else {
        assert_eq(index, OUTERMOST_SOURCE_SCOPE);
    }
}
write_scope_tree(tcx, body, scope_tree, w, OUTERMOST_SOURCE_SCOPE, 1, options);
writeln(w);`);
  const debug=implMethods(t,"TerminatorKind","fmt");
  out.push("class TerminatorKind extends Base {");
  source.push(select(t,"impl<'tcx> Debug for TerminatorKind<'tcx>{").join(" "));
  methods(debug,source,out)("fmt","(fmt: Formatter = []): string",[
    "self.fmt_head(fmt)?;let successor_count=self.successors().count();let labels=self.fmt_successor_labels();assert_eq!(successor_count,labels.len());",
    "let show_unwind=!matches!(self.unwind(),None|Some(UnwindAction::Cleanup(_)));",
    'let fmt_unwind=|fmt:&mut Formatter<\'_>|->fmt::Result{write!(fmt,"unwind ")?;match self.unwind(){',
    'Some(UnwindAction::Continue)=>write!(fmt,"continue"),Some(UnwindAction::Unreachable)=>write!(fmt,"unreachable"),',
    '}};match(successor_count,show_unwind){(0,false)=>Ok(()),(0,true)=>{write!(fmt," -> ")?;fmt_unwind(fmt)}',
    '(1,false)=>write!(fmt," -> {:?}",self.successors().next().unwrap()),',
    '_=>{write!(fmt," -> [")?;for(i,target) in self.successors().enumerate(){if i>0{write!(fmt,", ")?;}write!(fmt,"{}: {:?}",labels[i],target)?;}if show_unwind{write!(fmt,", ")?;fmt_unwind(fmt)?;}write!(fmt,"]")} }'
  ],`self.fmt_head(fmt);
let successor_count = self.successors().count();
let labels = self.fmt_successor_labels();
assert_eq(successor_count, labels.length);
let show_unwind = self.unwind() !== null && self.unwind() !== UnwindAction.Cleanup;
let fmt_unwind = (fmt: Formatter) => {
    write(fmt, "unwind ");
    switch (self.unwind()) {
        case UnwindAction.Continue: return write(fmt, "continue");
        case UnwindAction.Unreachable: return write(fmt, "unreachable");
        default: throw Error();
    }
};
if (successor_count === 0 && !show_unwind) return fmt.join("");
if (successor_count === 0 && show_unwind) {
    write(fmt, " -> ");
    fmt_unwind(fmt);
} else if (successor_count === 1 && !show_unwind) {
    write(fmt, " -> {:?}", self.successors().next().unwrap());
} else {
    write(fmt, " -> [");
    for (let [i, target] of self.successors().enumerate()) {
        if (i > 0) write(fmt, ", ");
        write(fmt, "{}: {:?}", labels[i], target);
    }
    if (show_unwind) {
        write(fmt, ", ");
        fmt_unwind(fmt);
    }
    write(fmt, "]");
}
return fmt.join("");`);
  source.push("}",select(t,"impl<'tcx> TerminatorKind<'tcx>{").join(" "));
  const impl=implMethods(t,"TerminatorKind","fmt_head");
  const project=methods(impl,source,out);
  project("fmt_head","(fmt: Formatter)",[
    'use self::TerminatorKind::*;match self{Goto{..}=>write!(fmt,"goto"),SwitchInt{discr,..}=>write!(fmt,"switchInt({discr:?})"),Return=>write!(fmt,"return"),',
    'Unreachable=>write!(fmt,"unreachable"),',
    'Call{func,args,destination,..}=>{write!(fmt,"{destination:?} = ")?;write!(fmt,"{func:?}(")?;for(index,arg) in args.iter().enumerate(){if index>0{write!(fmt,", ")?;}write!(fmt,"{:?}",arg.node)?;}write!(fmt,")")}',
    'Assert{cond,expected,msg,..}=>{write!(fmt,"assert(")?;if !expected{write!(fmt,"!")?;}write!(fmt,"{cond:?}, ")?;msg.fmt_assert_args(fmt)?;write!(fmt,")")}','}'
  ],`switch (self.kind.tag) {
    case "Goto": return write(fmt, "goto");
    case "SwitchInt": return write(fmt, "switchInt({discr:?})", operand(self.kind.discr));
    case "Return": return write(fmt, "return");
    case "Unreachable": return write(fmt, "unreachable");
    case "Call": {
        let {func, args, destination} = self.kind;
        write(fmt, "{destination:?} = ", place(destination));
        write(fmt, "{func:?}(", operand(func));
        let index = 0;
        for (let arg of args) {
            if (index > 0) write(fmt, ", ");
            write(fmt, "{:?}", operand(arg.node));
            index++;
        }
        return write(fmt, ")");
    }
    case "Assert": {
        let {cond, expected, msg} = self.kind;
        write(fmt, "assert(");
        if (!expected) write(fmt, "!");
        write(fmt, "{cond:?}, ", operand(cond));
        fmt_assert_args(msg, fmt);
        return write(fmt, ")");
    }
}`);
  project("fmt_successor_labels","(): string[]",[
    "use self::TerminatorKind::*;match *self{Return","|Unreachable","=>vec![],",
    'Goto{..}=>vec!["".into()],SwitchInt{ref targets,..}=>targets.values.iter().map(|&u|Cow::Owned(u.to_string())).chain(iter::once("otherwise".into())).collect(),',
    'Call{target:Some(_),unwind:_,..}=>vec!["return".into()],','Call{target:None,unwind:_,..}=>vec![],',
    'Assert{unwind:_,..}=>vec!["success".into()],',"}"
  ],`switch (self.kind.tag) {
    case "Return": case "Unreachable": return [];
    case "Goto": return [""];
    case "SwitchInt": {
        let targets = self.kind.targets;
        return targets.values.map(u => u.toString()).concat("otherwise");
    }
    case "Call": return self.kind.target === null ? [] : ["return"];
    case "Assert": return ["success"];
}`);
  source.push("}");
  out.push("}");
  return projection(file,source,out);
}

if(import.meta.main)await writeFragments([await mirPrettyFragment()]);

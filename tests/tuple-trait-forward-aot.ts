import {EmptyLabelManySpans,impl} from "../output/rustc_ast_passes/src/diagnostics";

type Sink=Parameters<typeof impl.add_to_diag>[1];
type Items=Parameters<Sink["span_labels"]>[0];
const spans=[{},{}] as Items;
const receiver={} as Sink;
receiver.span_labels=function(values,label){
  console.log(values===spans,values.length,JSON.stringify(label));
  return this;
};
impl.add_to_diag(new EmptyLabelManySpans(spans),receiver);

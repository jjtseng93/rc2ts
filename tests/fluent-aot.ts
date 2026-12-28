import {format_diag_message as format, format_diag_messages, DiagMessageAddArgForDiagMessage,DiagMessageAddArgForEagerDiagMessageBuilder,EagerDiagMessageBuilder as Eager} from "../output/rustc_errors/src/formatting";
import {Style} from "../output/rustc_errors/src/lib.Style.enum";
export function run(){
  const builder=DiagMessageAddArgForDiagMessage.arg({inline:"測試 {$n ->\n [one] single\n *[other] {$text} × {$n}\n}"},"n",3);
  DiagMessageAddArgForEagerDiagMessageBuilder.arg(builder,"text","🐈");
  if(Eager.format(builder)!=="測試 🐈 × 3")throw Error("plural");
  const args=new Map<string,string|number>([["name","✅"],["qty",1]]);
  if(format({inline:'{STREQ($name, "✅") ->\n [true] ✅\n *[false] 🔴\n}'},args)!=="✅")throw Error("STREQ");
  if(format_diag_messages([["{$name}",Style.NoStyle],[{inline:"{$name}"},Style.NoStyle]],args)!=="{$name}✅")throw Error("style");
}
if(import.meta.main)run();

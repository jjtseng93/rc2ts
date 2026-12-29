import {check_pointers,BorrowedFieldProjectionMode as Mode} from "../output/rustc_mir_transform/src/check_pointers";
import {cx,Frame,raw,obj,insert} from "./pointer-aot";
const frame=new Frame(raw(obj));
check_pointers(cx,frame,[],insert,Mode.FollowProjections);
for(const data of frame.basic_blocks.raw)console.log(JSON.stringify(data.terminator));

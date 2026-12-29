import {test_timestamp_serialization,test_find_source_directory_in_iter} from "../output/rustc_incremental/src/persist/fs/tests";
import {find_source_directory_in_iter,extract_timestamp_from_session_dir,string_to_timestamp,
  timestamp_to_string} from "../output/rustc_incremental/src/persist/fs.session";
import {deref} from "../output/rustc_data_structures/src/base_n";
import {str,assert_eq} from "../src/host-fs";

test_timestamp_serialization();
test_find_source_directory_in_iter();
const name="暫存/🪴/s-z-0000-final";
const paths=["s-甲-00-final","s-0-0000-final",name,"s-z-0000-final","s-zz-0000.lock","s-zz-00-working"];
const indices=str.match_indices("甲😀-x-y","-");
assert_eq(0xffff_ffff_ffff_ffffn*1000n,string_to_timestamp(deref(timestamp_to_string(0xffff_ffff_ffff_ffffn*1000n))));
assert_eq(10000n,string_to_timestamp("+A"));
console.log(find_source_directory_in_iter(paths)===name,
  indices[0]===7,str.slice("甲😀-x-y",0,7)==="甲😀",
  extract_timestamp_from_session_dir("s-😀-00-final")==="timestamp not an int");

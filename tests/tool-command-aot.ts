import * as t from "../output/rustc_codegen_ssa/src/back/apple/tests";
t.test_add_version_to_llvm_target();
t.lookup_developer_dir();
await t.lookup_sdk();
t.lookup_sdk_verbose();
t.try_lookup_invalid_sdk();

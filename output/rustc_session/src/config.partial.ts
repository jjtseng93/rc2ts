import * as s from "../../../src/session";

export function build_session_options(early_dcx: s.EarlyDiagCtxt, matches: s.Matches, has_input: boolean) {
    const edition = s.parse_crate_edition(early_dcx, matches, has_input);
    const crate_name = matches.opt_str("crate-name");
    const unstable_opts = new s.UnstableOptions();
    const output_types = parse_output_types(early_dcx, unstable_opts, matches);
    return { output_types, unstable_opts, crate_name, edition };
}

export function parse_output_types(early_dcx: s.EarlyDiagCtxt, unstable_opts: s.UnstableOptions, matches: s.Matches): s.OutputTypes {
    const output_types = new s.OutputTypes();
    if (!unstable_opts.parse_crate_root_only) {
        for (const list of matches.opt_strs("emit")) {
            for (const arg of String(list).split(',')) {
                const [shorthand, path] = split_out_file_name(arg);
                const output_type = s.from_shorthand(shorthand);
                if (!output_type) early_dcx.early_fatal("unknown emission type: `{shorthand}` - expected one of: {display}".replace("{shorthand}", shorthand).replace("{display}", s.shorthands_display()));
                if (output_type === s.OutputType.ThinLinkBitcode.shorthand && !unstable_opts.unstable_options) {
                    early_dcx.early_fatal(s.OutputType.ThinLinkBitcode.shorthand + " requested but -Zunstable-options not specified");
                }
                output_types.insert(output_type, path);
            }
        }
    }
    if (output_types.is_empty()) {
        output_types.insert(s.OutputType.Exe.shorthand, undefined);
    }
    return output_types;
}

function split_out_file_name(arg: string): [string, s.OutFileName] {
    const [kind, path] = s.split_once(arg, '=');
    if (path === undefined) return [arg, undefined];
    if (path === "-") return [kind, s.OutFileName.Stdout];
    return [kind, s.OutFileName.Real(path)];
}

import {rustc_driver, ExitCode} from "./deps";

rustc_driver.override_c_allocator_in_binary();

export function main(): ExitCode {
    return rustc_driver.main();
}

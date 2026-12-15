---
name: machine-resources
description: Use whenever you create a VM, container, simulator or emulator, or launch Chrome for automation. Reuse what fits, size the work to the machine you are on, and delete what the run created when it ends.
---

# Machine resources

The machine you run on is shared by many agents and by the person. When your run ends, it holds no more VMs, disks, containers, images, simulators, emulators, browser clones or SDKs than it did when you started. While you work, its free disk, memory and CPU stay healthy for everyone else.

## Principles

- **Reuse before creating.** Look for a VM, container, simulator or emulator that already fits and use it.
- **Record what you create.** Note what exists before the run, then write down each thing the run adds: profile names, container, volume and image ids, simulator and AVD names, SDK packages.
- **Delete what you created, with the storage behind it.** A tool's delete command often leaves its disk, volume or cache behind. Check that the space came back.
- **Leave alone what you did not create,** including anything you reused, and anything whose creator you cannot tell. The one exception is a leftover no owner can claim, such as a disk no VM can own: clear it once you have confirmed that, and when you are unsure, leave it and mention it to the person.
- **Size parallel work to the machine.** Watch free memory, disk and load as shares of what the machine has, and run as many instances as that allows. When it runs short, keep going: shut down idle instances, reuse or slim instead of creating, and delete what the run no longer needs.
- **Measure free space with `df`.** Clones that share disk blocks, such as Chrome's code-sign clones, make `du` overcount.

## Examples

- **Colima:** Colima 0.10 keeps a profile's data disk unless you delete it with `--data`: `colima delete -f --data -p <profile>`. A folder in `~/.colima/_lima/_disks/` is a leftover only when no VM can own it. Before deleting one, confirm all three: no profile in `colima list` and no instance in `limactl list` maps to it (folder `colima-<name>` belongs to profile `<name>`, and folder `colima` to the profile listed as `default`); it has not been modified for at least a day; and no `colima start`, `limactl start` or `limactl create` is running on the machine, since a starting VM makes its disk before it appears in either list.
- **Lima:** `limactl delete -f <name>` removes the instance and its own disk. Delete each extra disk you made with `limactl disk create` with `limactl disk delete <disk>`.
- **Docker:** remove the containers, volumes and images the run added (`docker rm`, `docker volume rm`, `docker image rm`); compare with `docker image ls` from before the run.
- **Chrome:** launch installed Google Chrome for automation with `--disable-features=MacAppCodeSignClone`, or use Chrome for Testing or Playwright's bundled Chromium, so its code-sign clones do not pile up on macOS.
- **Simulators and emulators:** shut each one down as soon as its journey is idle, and clean up as `ios-simulators` and `android-emulators` say.

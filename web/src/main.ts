// SPDX-License-Identifier: GPL-3.0-or-later

import { mount } from "svelte";
import Main from "./ui/Main.svelte";
import "./ui/styles.css";

const target = document.getElementById("app")!;
target.replaceChildren();
mount(Main, { target });

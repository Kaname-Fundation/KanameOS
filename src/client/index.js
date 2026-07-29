/*
 * KanameOS™ - Web Based Operating System
 *
 * Copyright (c) 2026 Abdul Vaiz Vahry Iskandar <cyberaioff@gmail.com>
 * All rights reserved.
 *
 * ---------------------------------------------------------
 * Based on OS.js - JavaScript Cloud/Web Desktop Platform
 * Copyright (c) Anders Evenrud <andersevenrud@gmail.com>
 * ---------------------------------------------------------
 *
 * Redistribution and use in source and binary forms...
 */

//
// This is the client bootstrapping script.
// This is where you can register service providers or set up
// your libraries etc.
//
// https://manual.os-js.org/guide/provider/
// https://manual.os-js.org/install/
// https://manual.os-js.org/resource/official/
//

import deepmerge from "deepmerge";
import Core from "./core.js";
import defaultConfig from "./config.js";
import { services } from "./services.js";
import HoshinoServiceProvider from "./init/hoshino.js";
// import HoshinoInit from "./init/hoshino.js";
import Window from "./window.js";
import Application from "./application.js";
import "./index.scss";

// Overrides delivered by /config.js, so an admin can change client settings by
// editing kaname.config.json and reloading instead of rebuilding the bundle.
// Arrays replace rather than concatenate, matching the server side.
const merge = deepmerge.default || deepmerge;
const config = merge(defaultConfig, window.KANAMEOS_CONFIG || {}, {
  arrayMerge: (target, source) => source
});

const init = async () => {
  const KanameOS = new Core(config, {});

  // Expose service classes for runtime management (systemctl)
  // We map the services object back to just the provider classes for compatibility
  KanameOS.serviceClasses = Object.keys(services).reduce((acc, name) => {
    acc[name] = services[name].provider;
    return acc;
  }, {});

  // Expose full service definitions for dependency graph
  KanameOS.serviceDefinitions = services;

  // Expose Core Internals for external packages (Modular Desktop/Notifications)
  KanameOS.Window = Window;
  KanameOS.Application = Application;

  // Initialize the Hoshino Service Provider (modular init system)

  const hoshinoInstance = new HoshinoServiceProvider(KanameOS, config);
  // Register as singleton for global access

  KanameOS.singleton("webos/service", () => hoshinoInstance);

  KanameOS.emit("osjs/splash:update", 10, "Initializing services...");
  await hoshinoInstance.start(services);

  KanameOS.emit("osjs/splash:update", 40, "Booting system...");
  KanameOS.boot();
};

window.addEventListener("DOMContentLoaded", () => init());

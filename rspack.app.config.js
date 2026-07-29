/*
 * Builds a single package from vfs/apps using the root dependencies, so
 * installed packages can be rebuilt without an npm install in each one.
 *
 * Usage: APP_DIR=vfs/apps/Terminal npx rspack build --config rspack.app.config.js
 */
const path = require("path");
const rspack = require("@rspack/core");

if (!process.env.APP_DIR) {
  throw new Error("APP_DIR is required, e.g. APP_DIR=vfs/apps/Terminal");
}

const appDir = path.resolve(__dirname, process.env.APP_DIR);
const mode = process.env.NODE_ENV || "production";

module.exports = {
  mode,
  devtool: "source-map",
  entry: {
    main: path.resolve(appDir, "index.js"),
  },
  output: {
    path: path.resolve(appDir, "dist"),
    filename: "[name].js",
    // metadata.json already lives in dist and is served from there
    clean: false,
    library: {
      name: path.basename(appDir),
      type: "umd",
    },
  },
  resolve: {
    extensions: [".js", ".mjs", ".json"],
    modules: [path.resolve(__dirname, "node_modules"), "node_modules"],
  },
  resolveLoader: {
    modules: [path.resolve(__dirname, "node_modules"), "node_modules"],
  },
  optimization: {
    minimize: mode === "production",
  },
  plugins: [
    new rspack.CssExtractRspackPlugin({
      filename: "[name].css",
    }),
  ],
  module: {
    rules: [
      {
        test: /\.(svg|png|jpe?g|gif|webp)$/,
        type: "asset/resource",
      },
      {
        test: /\.(sa|sc|c)ss$/,
        use: [
          rspack.CssExtractRspackPlugin.loader,
          {
            loader: "css-loader",
            options: {sourceMap: true},
          },
          {
            loader: "sass-loader",
            options: {
              sourceMap: true,
              sassOptions: {
                silenceDeprecations: ["legacy-js-api"],
              },
            },
          },
        ],
      },
      {
        test: /\.m?js$/,
        exclude: /node_modules/,
        use: {
          loader: "builtin:swc-loader",
          options: {
            sourceMaps: true,
            jsc: {
              parser: {syntax: "ecmascript"},
            },
          },
        },
      },
    ],
  },
};

# luci-app-dufs

A LuCI application plugin for managing the [dufs](https://github.com/sigoden/dufs) file server via a web interface on OpenWrt routers.

![demo](./demo.avif)

## Features

- Supports static file serving
- Supports file uploads and downloads
- Supports downloading entire folders as ZIP files
- Supports file search
- Supports the WebDAV protocol
- Supports access control (username/password authentication)
- Supports HTTPS
- Supports custom ports and path prefixes

## Installation Methods

### Method 1: Directly Install a Pre-built IPK (Recommended)

Download the latest `.ipk` file from the project’s [Release page](https://github.com/macm4/luci-app-dufs/releases), then install it via OpenWrt.




---

### Method 2: Manually Build the IPK

If you need to use the latest version of dufs or want to build it yourself, follow these steps:

#### Step 1: Download and Prepare the dufs Source Code

Visit the [dufs GitHub Releases](https://github.com/sigoden/dufs/releases) page and download the archive for your architecture.

For most OpenWrt routers based on the ARM architecture, select `aarch64-unknown-linux-musl.tar.gz` (AArch64/ARM64):

```sh
# Perform the following steps on your local computer
# 1. Download the project source code and navigate to the folder using `cd`


# 2. Download dufs (assuming version 0.45.0; please adjust according to the actual version number)
curl -L -o dufs.tar.gz “https://github.com/sigoden/dufs/releases/download/v0.45.0/dufs-v0.45.0-aarch64-unknown-linux-musl.tar.gz”

# 3. Extract
tar -xzf dufs.tar.gz
```


#### Step 2: Place the dufs binary file in the project directory

Copy the extracted `dufs` executable file to the corresponding directory in this project:

```sh
# Copy the binary file to the `bin` directory of `luci-app-dufs`
cp dufs luci-app-dufs/root/usr/bin/dufs

# Ensure the file is executable
chmod +x luci-app-dufs/root/usr/bin/dufs
```

#### Step 3: Run the build script

```sh
# Run the build script
# Parameter description:
#   First parameter: Version number (format: dufs version-revision), e.g., 0.45.0-4
#   Second parameter: Output directory, e.g., ./dist

./scripts/build_opkg_ipk.sh 0.45.0-4 ./dist
```

**Output directory structure:**

```
./dist/
└── luci-app-dufs_0.45.0-4_all.ipk    # Generated installation package
```

#### Step 4: Install on the Router

Install via the OpenWrt web UI

or

```sh
# Upload the generated IPK file to the router
scp ./dist/luci-app-dufs_0.45.0-4_all.ipk root@<router IP>:/tmp/

# Log in to the router via SSH and install
ssh root@<router IP>
opkg install /tmp/luci-app-dufs_0.45.0-4_all.ipk
```


### Access

Once the service is running, access it via the following addresses:

- **HTTP**: `http://<router IP>:5000/`
- **WebDAV**: `http://<router IP>:5000/` (connect using a WebDAV client)



## Uninstall

Uninstall via the OpenWrt web UI

or

```sh
ssh root@<router IP>
opkg remove luci-app-dufs
```

## Related Links

- [dufs Official Repository](https://github.com/sigoden/dufs)

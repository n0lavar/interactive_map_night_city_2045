const fs = require('node:fs');

const nativeRealpath = fs.realpathSync.native;

// Some Windows environments reject the native lookup even for readable files.
fs.realpathSync.native = (path, options) => {
  try {
    return nativeRealpath(path, options);
  } catch (error) {
    if (error.code !== 'EPERM') {
      throw error;
    }
    return fs.realpathSync(path, options);
  }
};

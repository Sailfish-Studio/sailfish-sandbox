const USERNAME_REGEX = /^[a-zA-Z-_0-9]{3,30}$/;

export const isValidUsername = (username: string): boolean => USERNAME_REGEX.test(username);

const isInteger = (numStr: string): boolean => {
  const num = +numStr;
  const fractional = num - Math.floor(num);
  return !Number.isNaN(num) &&
    Number.isFinite(num) &&
    num.toString() === numStr &&
    fractional === 0;
};

export const isValidIdentifier = (id: string): boolean => isInteger(id) && +id >= 0;

export const isValidOffset = (offset: string): boolean => isInteger(offset) && +offset >= 0;

export const isValidAssetMd5ext = (md5ext: string): boolean => {
  const parts = md5ext.split('.');
  if (parts.length !== 2) {
    return false;
  }
  const [hash, extension] = parts;
  if (hash === undefined || extension === undefined) {
    return false;
  }
  return hash.length === 32 && !/[^a-z0-9]/.test(hash) && extension.length > 0;
};

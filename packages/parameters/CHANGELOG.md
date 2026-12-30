# Change Log

## [2.39.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.38.0...v2.39.0) (2026-12-30)

### Bug Fixes

- honor the max age variable in getParametersByName ([#6275](https://github.com/aws-powertools/powertools-lambda-typescript/issues/6275)) ([5327ea1](https://github.com/aws-powertools/powertools-lambda-typescript/commit/5327ea1697b2d0684febeba2975be4b366e7cb0f))
- accept parameter ARNs in getParametersByName ([#6261](https://github.com/aws-powertools/powertools-lambda-typescript/issues/6261)) ([e0141b3](https://github.com/aws-powertools/powertools-lambda-typescript/commit/e0141b3febd50357ba1ebd2f9b52218505680f8f))

### Maintenance

- fix unsafe type assertions ([#6270](https://github.com/aws-powertools/powertools-lambda-typescript/issues/6270)) ([83b1f7b](https://github.com/aws-powertools/powertools-lambda-typescript/commit/83b1f7bd8eecdc420a825da88f9e2c70605b5ca4))
## [2.38.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.37.0...v2.38.0) (2026-12-23)

### Bug Fixes

- cache falsy values and report transform errors ([#6097](https://github.com/aws-powertools/powertools-lambda-typescript/issues/6097)) ([d9059c8](https://github.com/aws-powertools/powertools-lambda-typescript/commit/d9059c8c5fb8fdfb9d26bdef7de5d8925ae16186))
- fix edge cases found by auditing the package ([#6169](https://github.com/aws-powertools/powertools-lambda-typescript/issues/6169)) ([29b34ce](https://github.com/aws-powertools/powertools-lambda-typescript/commit/29b34ce71934d32b05aef709fc25cf577aca5800))
## [2.37.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.36.0...v2.37.0) (2026-11-21)

### Features

- support flags and context in AppConfig Agent requests ([#5951](https://github.com/aws-powertools/powertools-lambda-typescript/issues/5951)) ([c3445f5](https://github.com/aws-powertools/powertools-lambda-typescript/commit/c3445f50b9a5a13ba2bd96c935d76bd1b25223e0))
- expose HTTP status on AppConfig Agent errors ([#5922](https://github.com/aws-powertools/powertools-lambda-typescript/issues/5922)) ([ba5a918](https://github.com/aws-powertools/powertools-lambda-typescript/commit/ba5a918a70ea8b47c628d10a3589b42fd50905e3))

### Bug Fixes

- stop getParametersByName mutating caller options ([#5862](https://github.com/aws-powertools/powertools-lambda-typescript/issues/5862)) ([faa8220](https://github.com/aws-powertools/powertools-lambda-typescript/commit/faa82205410dec1bdbb5179b891bc80413613f75))
- merge DynamoDB getMultiple expression attribute maps ([#5857](https://github.com/aws-powertools/powertools-lambda-typescript/issues/5857)) ([616d786](https://github.com/aws-powertools/powertools-lambda-typescript/commit/616d78652577e9d80d0c9e63b30085b26e99f085))
- cache and transform mixed-batch decrypted parameters ([#5841](https://github.com/aws-powertools/powertools-lambda-typescript/issues/5841)) ([b31e79e](https://github.com/aws-powertools/powertools-lambda-typescript/commit/b31e79e21dde21d57a09f4786f69609d0d85468c))
## [2.36.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.35.0...v2.36.0) (2026-10-06)

### Bug Fixes

- include request options in cache key ([#5623](https://github.com/aws-powertools/powertools-lambda-typescript/issues/5623)) ([a02f7bc](https://github.com/aws-powertools/powertools-lambda-typescript/commit/a02f7bce583722153a149d4f3757ca80486dd2f5))
## [2.35.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.34.0...v2.35.0) (2026-08-18)

### Features

- add support for AppConfig Agent ([#5399](https://github.com/aws-powertools/powertools-lambda-typescript/issues/5399)) ([f1deacc](https://github.com/aws-powertools/powertools-lambda-typescript/commit/f1deacc60955a2fb7ba4ea346af23d2204bca837))
## [2.34.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.33.1...v2.34.0) (2026-07-10)

### Features

- add throwOnMissing option to fail fast on missing values ([#5343](https://github.com/aws-powertools/powertools-lambda-typescript/issues/5343)) ([f81d247](https://github.com/aws-powertools/powertools-lambda-typescript/commit/f81d24796fc8e4afc2e5ac8c29d5de388fa9615e))
## [2.33.1](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.33.0...v2.33.1) (2026-05-25)

**Note:** Version bump only for this package

## [2.33.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.32.0...v2.33.0) (2026-04-14)

**Note:** Version bump only for this package

## [2.32.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.31.0...v2.32.0) (2026-03-19)

**Note:** Version bump only for this package

## [2.31.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.30.2...v2.31.0) (2026-02-10)

### Features

- pass underlying SDK error as cause to `GetParameterError` ([#4936](https://github.com/aws-powertools/powertools-lambda-typescript/issues/4936)) ([b3499db](https://github.com/aws-powertools/powertools-lambda-typescript/commit/b3499dbfe29adc8f7fa07e5b8f3b4718e4525fa7))
## [2.30.2](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.30.1...v2.30.2) (2026-01-12)

**Note:** Version bump only for this package

## [2.30.1](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.30.0...v2.30.1) (2026-01-06)

**Note:** Version bump only for this package

## [2.30.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.29.0...v2.30.0) (2025-12-11)

**Note:** Version bump only for this package

## [2.29.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.28.1...v2.29.0) (2025-11-21)

**Note:** Version bump only for this package

## [2.28.1](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.28.0...v2.28.1) (2025-10-23)

**Note:** Version bump only for this package

## [2.28.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.27.0...v2.28.0) (2025-10-21)

**Note:** Version bump only for this package

## [2.27.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.26.1...v2.27.0) (2025-09-24)

**Note:** Version bump only for this package

## [2.26.1](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.26.0...v2.26.1) (2025-09-15)

**Note:** Version bump only for this package

## [2.26.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.25.2...v2.26.0) (2025-09-11)

**Note:** Version bump only for this package

## [2.25.2](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.25.1...v2.25.2) (2025-08-26)

### Maintenance

- fix SonarQube code quality issues and optimize imports ([#4359](https://github.com/aws-powertools/powertools-lambda-typescript/issues/4359)) ([59a191d](https://github.com/aws-powertools/powertools-lambda-typescript/commit/59a191d976148a2e36a5ad2b0352e82216eaf043))
## [2.25.1](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.25.0...v2.25.1) (2025-08-14)

**Note:** Version bump only for this package

## [2.25.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.24.1...v2.25.0) (2025-08-12)

**Note:** Version bump only for this package

## [2.24.1](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.24.0...v2.24.1) (2025-07-29)

### Improvements

- replace EnvironmentVariablesService class with helper functions in Parameters ([#4168](https://github.com/aws-powertools/powertools-lambda-typescript/issues/4168)) ([ce4e618](https://github.com/aws-powertools/powertools-lambda-typescript/commit/ce4e6181ffed20153f3743707fdd31f68f392e0c))
## [2.24.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.23.0...v2.24.0) (2025-07-15)

**Note:** Version bump only for this package

# [2.23.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.22.0...v2.23.0) (2025-07-02)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

# [2.22.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.21.0...v2.22.0) (2025-06-20)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

# [2.21.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.20.0...v2.21.0) (2025-06-03)

### Bug Fixes

* **parameters:** preserve original stack trace on transform failures … ([#3982](https://github.com/aws-powertools/powertools-lambda-typescript/issues/3982)) ([583e3ae](https://github.com/aws-powertools/powertools-lambda-typescript/commit/583e3ae9a5095a1185b2bd9dff31e6f3f50ff577))

# [2.20.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.19.1...v2.20.0) (2025-05-20)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

## [2.19.1](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.19.0...v2.19.1) (2025-05-05)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

# [2.19.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.18.0...v2.19.0) (2025-04-24)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

# [2.18.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.17.0...v2.18.0) (2025-04-07)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

# [2.17.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.16.0...v2.17.0) (2025-03-25)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

# [2.16.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.15.0...v2.16.0) (2025-03-07)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

# [2.15.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.14.0...v2.15.0) (2025-02-25)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

# [2.14.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.13.1...v2.14.0) (2025-02-10)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

## [2.13.1](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.13.0...v2.13.1) (2025-01-28)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

# [2.13.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.12.0...v2.13.0) (2025-01-14)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

# [2.12.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.11.0...v2.12.0) (2024-12-17)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

# [2.11.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.10.0...v2.11.0) (2024-11-20)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

# [2.10.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.9.0...v2.10.0) (2024-10-22)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

# [2.9.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.8.0...v2.9.0) (2024-10-07)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

# [2.8.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.7.0...v2.8.0) (2024-09-16)

### Features

* **parameters:** adds setParameter function to store SSM parameters ([#3020](https://github.com/aws-powertools/powertools-lambda-typescript/issues/3020)) ([8fd5479](https://github.com/aws-powertools/powertools-lambda-typescript/commit/8fd5479c6da2d60921df92fe7e5e72a0e03d5745))

# [2.7.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.6.0...v2.7.0) (2024-08-08)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

# [2.6.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.5.0...v2.6.0) (2024-07-25)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

# [2.5.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.4.0...v2.5.0) (2024-07-15)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

# [2.4.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.3.0...v2.4.0) (2024-07-10)

### Features

* **internal:** support Middy.js 5.x ([#2748](https://github.com/aws-powertools/powertools-lambda-typescript/issues/2748)) ([1d7ad61](https://github.com/aws-powertools/powertools-lambda-typescript/commit/1d7ad61a569a4b1421dbe1754b0179f676cfede7))
* **maintenance:** drop support for Node.js 16.x ([#2717](https://github.com/aws-powertools/powertools-lambda-typescript/issues/2717)) ([e4eee73](https://github.com/aws-powertools/powertools-lambda-typescript/commit/e4eee73770ffccead9212a566335ec256a31af7d))

# [2.3.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.2.0...v2.3.0) (2024-06-27)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

# [2.2.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.1.1...v2.2.0) (2024-06-13)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

## [2.1.1](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.1.0...v2.1.1) (2024-05-14)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

# [2.1.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v2.0.4...v2.1.0) (2024-04-17)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

## 2.0.4 (2024-04-10)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

## 2.0.3 (2024-03-15)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

## 2.0.2 (2024-03-05)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

## 2.0.1 (2024-03-04)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

# [2.0.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v1.18.1...v2.0.0) (2024-03-04)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

## 1.18.1 (2024-02-20)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

## [1.18.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v1.17.0...v1.18.0) (2024-01-26)

### Bug Fixes

* **parameters:** refresh AppConfig session token after 24 hrs ([#1916](https://github.com/aws-powertools/powertools-lambda-typescript/issues/1916)) ([559ef2d](https://github.com/aws-powertools/powertools-lambda-typescript/commit/559ef2dd0d012cb8c4e378b2a1457a6f52885a17))

## [1.17.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v1.16.0...v1.17.0) (2023-11-24)

**maintenance:** drop support for Node.js 14 ([#1664](https://github.com/aws-powertools/powertools-lambda-typescript/issues/1664)) ([e2a0923](https://github.com/aws-powertools/powertools-lambda-typescript/commit/e2a09232f86167b5208be2daf892aa1ea433ce0f))

# [1.16.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v1.15.0...v1.16.0) (2023-11-16)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

# [1.15.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v1.14.2...v1.15.0) (2023-11-14)

### Features

* **maintenance:** add support for nodejs20.x runtime ([#1790](https://github.com/aws-powertools/powertools-lambda-typescript/issues/1790)) ([6b9b1bc](https://github.com/aws-powertools/powertools-lambda-typescript/commit/6b9b1bcb9baf4b3d8e0e5ec6709594aca09bb033))

## [1.14.2](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v1.14.1...v1.14.2) (2023-11-03)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

## [1.14.1](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v1.14.0...v1.14.1) (2023-10-31)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

# [1.14.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v1.13.1...v1.14.0) (2023-09-29)

### Features

* **layers:** add `arm64` to integration test matrix ([#1720](https://github.com/aws-powertools/powertools-lambda-typescript/issues/1720)) ([61ad5ac](https://github.com/aws-powertools/powertools-lambda-typescript/commit/61ad5ac3bcf7742684aeec28553ec294696f3301))

## [1.13.1](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v1.13.0...v1.13.1) (2023-09-21)

### Bug Fixes

* **maintenance:** remove upper peer dependency Middy ([#1705](https://github.com/aws-powertools/powertools-lambda-typescript/issues/1705)) ([df21ec8](https://github.com/aws-powertools/powertools-lambda-typescript/commit/df21ec8761b1be511c13c28fedd41bf0e2851061))

# [1.13.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v1.12.1...v1.13.0) (2023-09-18)

### Bug Fixes

* **parameters:** return type when options without transform is used ([#1671](https://github.com/aws-powertools/powertools-lambda-typescript/issues/1671)) ([b2fe341](https://github.com/aws-powertools/powertools-lambda-typescript/commit/b2fe34150a0d896f1755ca30cbe89175cdb66ff2))

## [1.12.1](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v1.12.0...v1.12.1) (2023-07-25)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

# [1.12.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v1.11.1...v1.12.0) (2023-07-25)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

## [1.11.1](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v1.11.0...v1.11.1) (2023-07-11)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

# [1.11.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v1.10.0...v1.11.0) (2023-06-29)

**Note:** Version bump only for package @aws-lambda-powertools/parameters

# [1.10.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v1.9.0...v1.10.0) (2023-06-23)

### Features

* **parameters:** review types and exports ([#1528](https://github.com/aws-powertools/powertools-lambda-typescript/issues/1528)) ([6f96711](https://github.com/aws-powertools/powertools-lambda-typescript/commit/6f96711625e212898b1c227c651beba7e709c9d1))

# [1.9.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v1.8.0...v1.9.0) (2023-06-09)

### Features

* **parameters:** add adaptive types to SecretsProvider ([#1411](https://github.com/aws-powertools/powertools-lambda-typescript/issues/1411)) ([5c6d527](https://github.com/aws-powertools/powertools-lambda-typescript/commit/5c6d527b0ad983e893ba07f8a334b4085b6ae6a7))

# [1.8.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v1.7.0...v1.8.0) (2023-04-07)

### Bug Fixes

* **parameters:** type import path in AppConfigProvider ([#1388](https://github.com/aws-powertools/powertools-lambda-typescript/issues/1388)) ([40a1a24](https://github.com/aws-powertools/powertools-lambda-typescript/commit/40a1a24de50ee086f76ab9c78d5fc03e5e7945cf))

### Features

* **parameters:** ability to set `maxAge` and `decrypt` via environment variables ([#1384](https://github.com/aws-powertools/powertools-lambda-typescript/issues/1384)) ([dcf6620](https://github.com/aws-powertools/powertools-lambda-typescript/commit/dcf6620f55004b69186cd69b0c42b1cdd9fd1ce4))
* **parameters:** add `clearCaches` function ([#1382](https://github.com/aws-powertools/powertools-lambda-typescript/issues/1382)) ([ec49023](https://github.com/aws-powertools/powertools-lambda-typescript/commit/ec49023c44c3873ba5396a45ee9b2a8ee031e84b))
* **parameters:** stronger types for SSM getParameter ([#1387](https://github.com/aws-powertools/powertools-lambda-typescript/issues/1387)) ([9d53942](https://github.com/aws-powertools/powertools-lambda-typescript/commit/9d53942fdd272213cf39c7fa87ffa78513dff37d))

# [1.7.0](https://github.com/aws-powertools/powertools-lambda-typescript/compare/v1.6.0...v1.7.0) (2023-03-20)

### Features

* **parameters:** AppConfigProvider to return the last valid value when the API returns empty value on subsequent calls ([#1365](https://github.com/aws-powertools/powertools-lambda-typescript/issues/1365)) ([97339d9](https://github.com/aws-powertools/powertools-lambda-typescript/commit/97339d9336ec67568e9e7fd079b3cfe006da1bba))

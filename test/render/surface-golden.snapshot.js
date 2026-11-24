'use strict';

// command surface 渲染基线指纹。由 test/render/surface-golden.test.js 校验。
// 键为 fixture 名称，值为 {终端宽度: sha1}。仅当可见输出发生预期变化时才更新。
const SURFACE_GOLDEN = {
  'agents-detail': {
    48: 'e41012bd8421cda039c48644b75efa4abf135dcc',
    80: '43cd689ef9cdd33ce1425e8e860d7679761c60ff',
    120: 'be038db92e0a51cc76372a51bce0a57095a079bc',
  },
  'agents-list': {
    48: '58ca655d5c51cb74050f40efc528eca3b5ffc8ad',
    80: 'd4abfbbc7d578f8083bc7da900de6a3bafe0e39b',
    120: 'c1c5bdddc5c3c71add8dfc796408428b5830e0c2',
  },
  'agents-tools': {
    48: 'c8241dedfdabdd11d5b28f54ed55253b7e31f4f3',
    80: '214e6225436de3c0fa6208fa7e76dbd4556a2e15',
    120: '907a16d0c685e36254eb5ac0238ef0610c005e43',
  },
  'btw': {
    48: 'f0b8c0db9e5ae08dc56ae4b4433d1afa969436ab',
    80: 'f0b8c0db9e5ae08dc56ae4b4433d1afa969436ab',
    120: 'f0b8c0db9e5ae08dc56ae4b4433d1afa969436ab',
  },
  'choice': {
    48: 'f41afcf212b0c2a81ce8224ce433f0b2379d55d7',
    80: 'f0b323a82a55ac6a560e236774e8f03f46b1c2cf',
    120: '1be3b0b1fa5b7aad06ab70b868ec3eea27cb8bbe',
  },
  'choice-inline-input': {
    48: 'c11b4fa26ecd8d583bc98b38a71d27e2e8261464',
    80: 'a237d44217c1d94337ae87720a74e6972cd57da7',
    120: 'a237d44217c1d94337ae87720a74e6972cd57da7',
  },
  'choice-multiple': {
    48: '796d5af46fc7db3a6716b3bf3411ca46918301e3',
    80: '257103b2e4cc0776a5bd343143364c9a28482801',
    120: '257103b2e4cc0776a5bd343143364c9a28482801',
  },
  'config-appearance': {
    48: '895a2d671ada77602ad8130d5f54ffe0801fc8eb',
    80: '86d30aa8397f5d89d9fa7a7d0af4a1dc7afab0a8',
    120: 'b1d646f1025437780f3bdc29b25f43aae7ff8247',
  },
  'config-error': {
    48: '7459631afd98a1f22b48e897cfd91b30053924e5',
    80: '605a3daf13cdc66668dc54553588a1d200ee75a6',
    120: 'c1c720eccb0092928792e16b6381f563d3eb9f53',
  },
  'config-general': {
    48: 'b00dc168f190a89c371670a7d9e6556c5ca3d334',
    80: '97268e6435828c8e35d4035acf53c36290da65c9',
    120: '5df7d142205c8b863a3c82561f60ce6938d9028f',
  },
  'config-models': {
    48: '3c8c4712cdd390b1d2eb4cf4f753a975cd2386bc',
    80: '0d01628eabc214a1c72b8394abce87ff25c89559',
    120: 'd680dab301a39e334b1e6b9f33398b03ef1563c8',
  },
  'config-sandbox': {
    48: 'da5691d2615378c089a6a24a094c81fd7a6e2ffd',
    80: 'e7ec66d8cc44999a076364334ff7b57c6ea8f008',
    120: '7161c5090ac4bc291e1085e3e509178d242020bc',
  },
  'config-status-line': {
    48: 'c284b2d5b50a71279c8e794c704f2da2cae41faa',
    80: '38d501d63a6816af1f0f43b05b1a8a340577bfc7',
    120: 'c1937e93515a9bbba3c370005ed95c89b6b7f7d6',
  },
  'config-system-prompt': {
    48: '3d76eadf098dec99ecd57f851d095040869b72c3',
    80: 'f45d5b5f0b63de3e97861461c5efbbd8885fa1b5',
    120: '3fca31bf5163d27e8f304f824bbb225de98c54f6',
  },
  'config-tools': {
    48: '3ed8901a8c00ba2e85e080418977a662505f26e3',
    80: '26596bcec69ceb2cf727bec5d2ac4aba46eae9cf',
    120: 'a3b67747a49f6f31191cc484727f4f53774e7658',
  },
  'confirm': {
    48: '23b022e3d20051d29746353e1db47d41b279c1b5',
    80: 'e1964c10cd38e979877b1a8a6235a1ae51fb63da',
    120: 'e1964c10cd38e979877b1a8a6235a1ae51fb63da',
  },
  'context': {
    48: '0c372eb62a291bc2ce7576232c4ea7fdf6715a8e',
    80: '61bfa82822796cbb30d05a3e9901d7cb98fa12c0',
    120: 'd6a84190a657b6d5eabdc95d948bf8021b781a75',
  },
  'copy': {
    48: 'e6d17dede54f6fc0ec591b164d5380de85915764',
    80: 'bbbe6ce2df712acae5ba21cd02820cdbe44c6804',
    120: '1d98c81a645bc684f858a2b1f35d9fabc55998b2',
  },
  'diff': {
    48: '588aa00cfde36f2c5d757d92be330b1d6ef6d4cd',
    80: 'ce90db69bb84636b0ca117c2b6a8e79c2b558de8',
    120: '97f1650ffe22c130bf3a95431cb295322cf44fe8',
  },
  'file-picker': {
    48: '7c3e29d728cc35151ab257431c1ca35051d32ddd',
    80: '162c6e3406e1829075ad6409ec4141df57f9e99f',
    120: '18e17e31f25847ebbb277317797d254901650ed4',
  },
  'hooks-entries': {
    48: '905a4470ce7fe6b316d8b8985fc972397171b486',
    80: '052598f8200e5d53e5ec60a4238bf0b576294c4b',
    120: '1e71a67d1aab61df0deda4a559217a2280461e4b',
  },
  'hooks-entry-detail': {
    48: 'b3be5a7007f5d1b4f63b5ac2cd3d749cd5df7b96',
    80: 'd930a8153828ad1ef57722a581b6ec43abd178c0',
    120: '61b912201abc1073d9d2ff467d4e0142db1a488e',
  },
  'hooks-events': {
    48: '3535d787a765421613d67c8be80d4a7fcb8dab9e',
    80: '503992fa70aa8c97c0f5833bf822af1dba243ac5',
    120: '92fcceb87fb7f74af1a020bd80afa7af4a1a9b4b',
  },
  'info': {
    48: '3c26414d06171fc635f32234b50878d2f44af3c8',
    80: '3c26414d06171fc635f32234b50878d2f44af3c8',
    120: '3c26414d06171fc635f32234b50878d2f44af3c8',
  },
  'mcp-confirm': {
    48: 'b0c8ab00ed1d3391953a0fb63762a3654f0a31b7',
    80: 'ddcca66c05cf27d3ea18bfd12cdef9d81631fca7',
    120: '3d0bb143e28e867a8bcdee9bdd26f702e2c56105',
  },
  'mcp-entries': {
    48: 'a6c8628b4901a6590d2821efbb1b98ad1a1b2499',
    80: 'f29d29dd1e9775e16283b619b460d80f8fdcb2b6',
    120: '757d043a4e42f2d8c3d8537e3a3a12c7d277e092',
  },
  'mcp-entry-detail': {
    48: '9c49d585cb9a777d3a936c952466bcde921fc6ea',
    80: 'be8bb5c835015f4d991b1b7bd79be947759bf830',
    120: 'ee5f25b19ff99113c0a4423e06ab9400a5b805ff',
  },
  'mcp-error': {
    48: 'f578dc040ad011f66b058736436d04b7f527a72a',
    80: 'b542e0d55d482aed32f81875926d7dd2462b44b1',
    120: '05b9424cb5838c191ec13348244ed5ee3fc5faa7',
  },
  'mcp-inventory': {
    48: 'de4c54707873eb5c33b3135b0cc09817e13f9614',
    80: '265a4c1fb85cdd116c1c651f3d95e9a04e3ec6f0',
    120: '53b6edadf485a35db860c3ad31a3b74a6df9b997',
  },
  'mcp-overview': {
    48: '93f1f69b930cc59b41125d55622c191ef87bb75e',
    80: '84bc736a8701a405cd4cf251085c437d3e2298fc',
    120: '25df3ef670194b71d5d769688c0a54b2c05f4279',
  },
  'mcp-server': {
    48: '06e4bfaf71733777a611b49418496212ad7f13b2',
    80: '9d9ff8c08d465120f57fc0ecc6cb3d569cac891d',
    120: '10502db0d8a317499c237bb0ce608827780e03b4',
  },
  'memory-catalog-detail': {
    48: '3073b2c254b7739730c29510e43ee345731a648e',
    80: 'a1de6c1259af51321579edf8c48f2d7900ea02e1',
    120: '07d87eff5d08a9b4e33f5e78bf449510f629c02b',
  },
  'memory-catalog-form': {
    48: '43fda7a6109de684b5583056f51c52306f46fadc',
    80: 'f31a6d90d12b7bece5f10fedfb136eb38d1c919f',
    120: '394923016fb1d34202f65624799fa1a1616afe72',
  },
  'memory-catalog-list': {
    48: 'd3dc1999b32f18bfc2cad997c81d1e9ca4df9c77',
    80: '34dcd5a450c8ffdfe680b743dcd8199d34264a4a',
    120: '6fb24f9a9099faf2389b92a510208962eee00a74',
  },
  'memory-delete-confirm': {
    48: 'af8cf10bca67c7f0560f4cb25276f85f6dc14923',
    80: '2aeaaa04c7628514ce0b05c3766e8365655cf9bb',
    120: '1f83f8e99086e6407165572b1084a72978e5f71b',
  },
  'memory-types': {
    48: '0c97857e7dbb668952486fec197c9729c71e4561',
    80: 'c96251506ec2166847c64620cfb8540e8587e6aa',
    120: '299f2e621faebd8d6ad1a55fd22a5face94be64a',
  },
  'memory-user-detail': {
    48: '6abfa35515affc0dfc536076339331160a396e8c',
    80: '7359874d65186e304b8a9c4ad7c4abc68f945627',
    120: 'd8b1aaac98addbcb590dee8ce115e6de1c138700',
  },
  'memory-user-list': {
    48: '668fb5e7de9f1093998d90d98f567042290ac879',
    80: '5a69e1b8e2b349310ecba2d83c3d3f0e7588797a',
    120: '414f0b5e676501a32a03c4978af364b6f8d34594',
  },
  'resume': {
    48: '5307bbc7d6bd56bfe84d0ec7db88a682f7e715f6',
    80: '68440fd675d5b1f31fd99c12d6d635dfea6b0a75',
    120: 'dbaad5376ea65255107a057e04eefc0eff67da5a',
  },
  'resume-preview': {
    48: 'a09604ad1c392443bc74595ef824b0f9312ef9af',
    80: '1590c16ba446c5cc9c424d7e346b71c787cce64c',
    120: 'c1352075fb189070104636687788963796ece4fd',
  },
  'scale': {
    48: '0921fdf68664a82289b84d5d981c6ea8b6181a6a',
    80: 'd30a3bae9367ea447cb42794d515bb4889b02d94',
    120: 'a8e9d9d6aaf1926b379acdfbb2eac7e3cdc938a9',
  },
  'select': {
    48: 'c70b645d76494ea7907ff12c665fdc7f9f1bd021',
    80: 'd86bf2f5aba09168f40114039ab6da9c49e0d8cf',
    120: 'df4a6fb871067ab2eb3df48ba4ec554bbdda55f0',
  },
  'skills': {
    48: 'f36e15c56996db5230da289c09af3fdd68f75d9d',
    80: '63adbf4493c9e67b13725723536985834448514d',
    120: '722b1435b3bdabe1aaa509250ca172eba27172c2',
  },
  'status-compaction': {
    48: 'b408629cba53d8d42cfd5eb6fd819372cccbaaca',
    80: '8fc30e496536a4b942952c81312468cba06e61af',
    120: '27c39a865fa839735d285f5325e60e22a2a43d22',
  },
  'status-overview': {
    48: 'c4f9dee698a23c34664676c1c234dec3eadae766',
    80: 'f96611eaa756daea19b88af3d3041001833d2da8',
    120: 'a3e4812f1fadad5fe419b6f93c5849689f833426',
  },
  'status-todos': {
    48: 'b9b6ff85f62a17e2b6aa3924d2200733348b428d',
    80: '89d884d7292b73813d71c5d2791c538faad13348',
    120: '92af78aa1593579142933f556c83a6245fdb72f5',
  },
  'tasks-confirm': {
    48: '7fd3ece62972a5e81ae440d008e491cac3f8e429',
    80: 'cd128fd3a191e0745c4b1e1a357d11664c02066e',
    120: '0854cfc519fcebe6356c74b5db9ccffed17a5338',
  },
  'tasks-detail': {
    48: 'e93cd0f5cfcb17ca659f019abd85557cd34a1653',
    80: '754f4c95f569fd351d680eecb3353e4530eb732b',
    120: 'ad2418b1258d1f8fdc5b14f626be83a6a6b005b3',
  },
  'tasks-list': {
    48: 'd63ec2bd032a4085a631b2ab6befccde5346ef79',
    80: '54f915b61c22ef206eb224481e8612745d1701c2',
    120: 'a23893406d9629480b0d78043345642bae980c28',
  },
  'usage-daily': {
    48: '656f093ccd900b17e180925f4df0cedcef72719c',
    80: '713178d1c43e31a6e696618847c885993caf2497',
    120: '713178d1c43e31a6e696618847c885993caf2497',
  },
  'usage-day-models': {
    48: '00c1f5d112eb32db0197ee0d1142351641c776dc',
    80: '739162de92b2dd221f8940618b0bce407fa47380',
    120: '739162de92b2dd221f8940618b0bce407fa47380',
  },
};

module.exports = {SURFACE_GOLDEN};

const http = require('http');

function makeRequest(path, method, data) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'localhost',
      port: 8080,
      path: path,
      method: method,
      headers: { 'Content-Type': 'application/json' }
    };

    const req = http.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => body += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(body) });
        } catch (e) {
          resolve({ status: res.statusCode, data: body });
        }
      });
    });

    req.on('error', reject);
    if (data) req.write(JSON.stringify(data));
    req.end();
  });
}

const testResults = [];

function assert(condition, testName, detail) {
  const passed = !!condition;
  testResults.push({
    name: testName,
    passed: passed,
    detail: detail || (passed ? '通过' : '失败')
  });
  return passed;
}

async function runTests() {
  console.log('=' .repeat(60));
  console.log('无人机旋翼气动噪声模拟系统测试报告');
  console.log('=' .repeat(60));
  console.log();

  // ============ 测试1: 桨叶数变化时谐波偏移 ============
  console.log('--- 测试1: 桨叶数变化时谐波偏移 ---');
  console.log();

  const params2Blades = {
    name: 'test-2blades',
    num_blades: 2,
    radius: 0.15,
    rpm: 3000,
    pitch: 10,
    chord_length: 0.02,
    airfoil_lift_coeff: 0.8,
    forward_velocity: 0
  };

  const params4Blades = {
    ...params2Blades,
    name: 'test-4blades',
    num_blades: 4
  };

  const observer = { x: 0.3, y: 0, z: 0.3 };

  const result2 = await makeRequest('/api/calculate-noise', 'POST', {
    params: params2Blades,
    observer: observer
  });

  const result4 = await makeRequest('/api/calculate-noise', 'POST', {
    params: params4Blades,
    observer: observer
  });

  // 断言1.1: 2桨叶BPF应为100Hz (2*3000/60)
  const bpf2 = result2.data.frequency;
  assert(
    Math.abs(bpf2 - 100) < 0.01,
    '断言1.1: 2桨叶BPF = 100Hz',
    `实际值: ${bpf2.toFixed(2)} Hz, 期望值: 100 Hz, 偏差: ${Math.abs(bpf2 - 100).toFixed(2)} Hz`
  );

  // 断言1.2: 4桨叶BPF应为200Hz (4*3000/60)
  const bpf4 = result4.data.frequency;
  assert(
    Math.abs(bpf4 - 200) < 0.01,
    '断言1.2: 4桨叶BPF = 200Hz',
    `实际值: ${bpf4.toFixed(2)} Hz, 期望值: 200 Hz, 偏差: ${Math.abs(bpf4 - 200).toFixed(2)} Hz`
  );

  // 断言1.3: 4桨叶BPF应是2桨叶的2倍
  assert(
    Math.abs(bpf4 - 2 * bpf2) < 0.01,
    '断言1.3: 4桨叶BPF = 2倍2桨叶BPF',
    `4桨叶BPF: ${bpf4.toFixed(2)} Hz, 2倍2桨叶BPF: ${(2 * bpf2).toFixed(2)} Hz`
  );

  // 断言1.4: 频谱数据存在且非空
  const spectrum2 = result2.data.spectrum;
  assert(
    spectrum2 && spectrum2.length > 0,
    '断言1.4: 2桨叶频谱数据存在',
    spectrum2 ? `频谱长度: ${spectrum2.length}` : '频谱数据为空'
  );

  // 断言1.5: 谐波数量正确 (前20阶)
  assert(
    spectrum2.length === 20,
    '断言1.5: 频谱包含20阶谐波',
    `实际长度: ${spectrum2 ? spectrum2.length : 0}, 期望长度: 20`
  );

  // 断言1.6: 2桨叶第1阶谐波频率=BPF=100Hz
  assert(
    spectrum2 && Math.abs(spectrum2[0].frequency - 100) < 0.01,
    '断言1.6: 2桨叶第1阶谐波频率=100Hz',
    `实际值: ${spectrum2 ? spectrum2[0].frequency.toFixed(2) : 'N/A'} Hz`
  );

  // 断言1.7: 4桨叶第1阶谐波频率=BPF=200Hz
  const spectrum4 = result4.data.spectrum;
  assert(
    spectrum4 && Math.abs(spectrum4[0].frequency - 200) < 0.01,
    '断言1.7: 4桨叶第1阶谐波频率=200Hz',
    `实际值: ${spectrum4 ? spectrum4[0].frequency.toFixed(2) : 'N/A'} Hz`
  );

  // 断言1.8: 4桨叶第2阶谐波频率=400Hz
  assert(
    spectrum4 && Math.abs(spectrum4[1].frequency - 400) < 0.01,
    '断言1.8: 4桨叶第2阶谐波频率=400Hz',
    `实际值: ${spectrum4 ? spectrum4[1].frequency.toFixed(2) : 'N/A'} Hz`
  );

  // 断言1.9: 谐波频率递增正确
  let freqCorrect = true;
  if (spectrum2 && spectrum2.length > 1) {
    for (let i = 1; i < spectrum2.length; i++) {
      if (Math.abs(spectrum2[i].frequency - spectrum2[i-1].frequency - 100) > 0.01) {
        freqCorrect = false;
        break;
      }
    }
  }
  assert(
    freqCorrect,
    '断言1.9: 2桨叶谐波频率递增100Hz',
    freqCorrect ? '所有谐波频率差=100Hz' : '发现谐波频率异常'
  );

  console.log();

  // ============ 测试2: 转速变化时总声压级变化 ============
  console.log('--- 测试2: 转速变化时总声压级变化 ---');
  console.log();

  const params2000 = {
    ...params2Blades,
    name: 'test-3000rpm',
    rpm: 3000
  };

  const params4000 = {
    ...params2Blades,
    name: 'test-6000rpm',
    rpm: 6000
  };

  const result2000 = await makeRequest('/api/calculate-noise', 'POST', {
    params: params2000,
    observer: observer
  });

  const result4000 = await makeRequest('/api/calculate-noise', 'POST', {
    params: params4000,
    observer: observer
  });

  const spl2000 = result2000.data.spl;
  const spl4000 = result4000.data.spl;
  const spectrum4000 = result4000;

  // 断言2.1: 3000rpm时声压级应在合理范围
  assert(
    spl2000 >= 30 && spl2000 < 120,
    '断言2.1: 3000rpm声压级在30-120dB范围',
    `实际值: ${spl2000.toFixed(2)} dB`
  );

  // 断言2.2: 6000rpm时声压级应在合理范围
  assert(
    spl4000 > 30 && spl4000 < 120,
    '断言2.2: 6000rpm声压级在30-120dB范围',
    `实际值: ${spl4000.toFixed(2)} dB`
  );

  // 断言2.3: 6000rpm声压级应大于3000rpm
  assert(
    spl4000 > spl2000,
    '断言2.3: 6000rpm声压级 > 3000rpm声压级',
    `6000rpm: ${spl4000.toFixed(2)} dB, 3000rpm: ${spl2000.toFixed(2)} dB, 差值: ${(spl4000 - spl2000).toFixed(2)} dB`
  );

  // 断言2.4: 6000rpm时BPF应为200Hz
  const bpf4000 = result4000.data.frequency;
  assert(
    Math.abs(bpf4000 - 200) < 0.1,
    '断言2.4: 6000rpm时BPF = 200Hz',
    `实际值: ${bpf4000.toFixed(2)} Hz, 期望值: 200 Hz`
  );

  // 断言2.5: 3000rpm时BPF应为100Hz
  const bpf2000 = result2000.data.frequency;
  assert(
    Math.abs(bpf2000 - 100) < 0.1,
    '断言2.5: 3000rpm时BPF = 100Hz',
    `实际值: ${bpf2000.toFixed(2)} Hz, 期望值: 100 Hz`
  );

  // 断言2.6: 声压级随转速增加而增加 (log-log近似)
  const splDiff = spl4000 - spl2000;
  assert(
    splDiff > 2 && splDiff < 30,
    '断言2.6: 转速加倍声压级增幅在2-30dB之间',
    `实际增幅: ${splDiff.toFixed(2)} dB, 预期范围: 2-30 dB`
  );

  console.log();

  // ============ 测试3: 后端声压谱数据验证 ============
  console.log('--- 测试3: 后端声压谱数据验证 ---');
  console.log();

  const testParams = {
    name: 'test-spectrum',
    num_blades: 3,
    radius: 0.15,
    rpm: 3000,
    pitch: 10,
    chord_length: 0.02,
    airfoil_lift_coeff: 0.8,
    forward_velocity: 5
  };

  const spectrumResult = await makeRequest('/api/calculate-noise', 'POST', {
    params: testParams,
    observer: observer
  });

  const spectrumData = spectrumResult.data;

  // 断言3.1: 返回数据包含spectrum字段
  assert(
    spectrumData.spectrum !== undefined,
    '断言3.1: 返回数据包含spectrum字段',
    spectrumData.spectrum ? '字段存在' : '字段缺失'
  );

  // 断言3.2: 返回数据包含harmonics字段
  assert(
    spectrumData.harmonics !== undefined,
    '断言3.2: 返回数据包含harmonics字段',
    spectrumData.harmonics ? '字段存在' : '字段缺失'
  );

  // 断言3.3: spectrum为数组
  assert(
    Array.isArray(spectrumData.spectrum),
    '断言3.3: spectrum是数组类型',
    `类型: ${Array.isArray(spectrumData.spectrum) ? 'Array' : typeof spectrumData.spectrum}`
  );

  // 断言3.4: harmonics为数组
  assert(
    Array.isArray(spectrumData.harmonics),
    '断言3.4: harmonics是数组类型',
    `类型: ${Array.isArray(spectrumData.harmonics) ? 'Array' : typeof spectrumData.harmonics}`
  );

  // 断言3.5: 每个频谱项包含frequency和spl
  if (spectrumData.spectrum && spectrumData.spectrum.length > 0) {
    const firstItem = spectrumData.spectrum[0];
    assert(
      firstItem.frequency !== undefined && firstItem.spl !== undefined,
      '断言3.5: 频谱项包含frequency和spl字段',
      `字段: ${Object.keys(firstItem).join(', ')}`
    );
  } else {
    assert(false, '断言3.5: 频谱项包含frequency和spl字段', '频谱为空');
  }

  // 断言3.6: 每个谐波项包含order, frequency, spl, amplitude
  if (spectrumData.harmonics && spectrumData.harmonics.length > 0) {
    const firstHarm = spectrumData.harmonics[0];
    assert(
      firstHarm.order !== undefined &&
      firstHarm.frequency !== undefined &&
      firstHarm.spl !== undefined &&
      firstHarm.amplitude !== undefined,
      '断言3.6: 谐波项包含order, frequency, spl, amplitude',
      `字段: ${Object.keys(firstHarm).join(', ')}`
    );
  } else {
    assert(false, '断言3.6: 谐波项包含order, frequency, spl, amplitude', '谐波为空');
  }

  // 断言3.7: 谐波振幅大于零
  if (spectrumData.harmonics && spectrumData.harmonics.length > 0) {
    const amplitude = spectrumData.harmonics[0].amplitude;
    assert(
      amplitude > 0,
      '断言3.7: 谐波振幅大于零',
      `振幅: ${amplitude.toExponential(4)} Pa`
    );
  }

  // 断言3.8: 频谱声压级随阶数衰减
  if (spectrumData.spectrum && spectrumData.spectrum.length > 1) {
    let decaying = true;
    for (let i = 1; i < spectrumData.spectrum.length; i++) {
      if (spectrumData.spectrum[i].spl > spectrumData.spectrum[i-1].spl) {
        decaying = false;
        break;
      }
    }
    assert(
      decaying,
      '断言3.8: 声压级随谐波阶数衰减',
      decaying ? '所有谐波逐级衰减' : '发现谐波异常增强'
    );
  }

  // 断言3.9: 基频应等于BPF (3桨叶x3000rpm/60 = 150Hz)
  if (spectrumData.spectrum && spectrumData.spectrum.length > 0) {
    const baseFreq = spectrumData.spectrum[0].frequency;
    assert(
      Math.abs(baseFreq - 150) < 0.01,
      '断言3.9: 基频=BPF=150Hz (3桨叶3000rpm)',
      `实际值: ${baseFreq.toFixed(2)} Hz, 期望值: 150 Hz`
    );
  }

  // 断言3.10: 前飞速度对噪声有影响
  const staticResult = await makeRequest('/api/calculate-noise', 'POST', {
    params: { ...testParams, forward_velocity: 0 },
    observer: observer
  });

  const forwardResult = await makeRequest('/api/calculate-noise', 'POST', {
    params: { ...testParams, forward_velocity: 20 },
    observer: observer
  });

  assert(
    Math.abs(staticResult.data.spl - forwardResult.data.spl) > 0.1,
    '断言3.10: 前飞速度影响声压级',
    `静止: ${staticResult.data.spl.toFixed(2)} dB, 前飞: ${forwardResult.data.spl.toFixed(2)} dB, 差值: ${Math.abs(staticResult.data.spl - forwardResult.data.spl).toFixed(2)} dB`
  );

  console.log();

  // ============ 测试4: 快照存储验证 ============
  console.log('--- 测试4: 快照存储包含频域数据 ---');
  console.log();

  const snapshotData = {
    rotor_param_id: null,
    observer_x: 0.3,
    observer_y: 0,
    observer_z: 0.3,
    spl_db: spl4000,
    frequency: bpf4000,
    directivity_data: { angles: [0, 90, 180], splValues: [80, 70, 75] },
    spectrum_data: spectrum4000.data.spectrum,
    harmonic_data: spectrum4000.data.harmonics
  };

  const saveResponse = await makeRequest('/api/snapshots', 'POST', snapshotData);

  // 断言4.1: 快照保存成功
  assert(
    saveResponse.data.id !== undefined,
    '断言4.1: 快照保存成功返回ID',
    saveResponse.data.id ? `ID: ${saveResponse.data.id}` : '保存失败'
  );

  // 断言4.2: 可以读取快照
  const snapshots = await makeRequest('/api/snapshots', 'GET');
  assert(
    snapshots.data && snapshots.data.length > 0,
    '断言4.2: 可读取快照列表',
    `快照数量: ${snapshots.data ? snapshots.data.length : 0}`
  );

  // 断言4.3: 最新快照包含spectrum_data
  if (snapshots.data && snapshots.data.length > 0) {
    const latestSnapshot = snapshots.data[0];
    assert(
      latestSnapshot.spectrum_data && Array.isArray(latestSnapshot.spectrum_data) && latestSnapshot.spectrum_data.length > 0,
      '断言4.3: 最新快照包含spectrum_data',
      latestSnapshot.spectrum_data ? `频谱长度: ${latestSnapshot.spectrum_data.length}` : '频谱数据缺失'
    );
  }

  // 断言4.4: 最新快照包含harmonic_data
  if (snapshots.data && snapshots.data.length > 0) {
    const latestSnapshot = snapshots.data[0];
    assert(
      latestSnapshot.harmonic_data && Array.isArray(latestSnapshot.harmonic_data) && latestSnapshot.harmonic_data.length > 0,
      '断言4.4: 最新快照包含harmonic_data',
      latestSnapshot.harmonic_data ? `谐波数量: ${latestSnapshot.harmonic_data.length}` : '谐波数据缺失'
    );
  }

  console.log();

  // ============ 输出测试结果汇总 ============
  console.log('=' .repeat(60));
  console.log('测试结果汇总');
  console.log('=' .repeat(60));

  const passed = testResults.filter(t => t.passed).length;
  const failed = testResults.filter(t => !t.passed).length;

  console.log(`\n总计: ${testResults.length} 项测试`);
  console.log(`通过: ${passed} ✓`);
  console.log(`失败: ${failed} ✗`);

  console.log('\n--- 通过的测试 ---');
  testResults.filter(t => t.passed).forEach(t => {
    console.log(`  ✓ ${t.name}`);
    console.log(`    ${t.detail}`);
  });

  if (failed > 0) {
    console.log('\n--- 失败的测试 ---');
    testResults.filter(t => !t.passed).forEach(t => {
      console.log(`  ✗ ${t.name}`);
      console.log(`    ${t.detail}`);
    });
  }

  console.log('\n' + '=' .repeat(60));

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch(console.error);

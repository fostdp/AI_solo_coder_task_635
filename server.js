const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const cors = require('cors');
const bodyParser = require('body-parser');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 8080;

app.use(cors());
app.use(bodyParser.json());
app.use(express.static(path.join(__dirname, 'public')));

const db = new sqlite3.Database('./drone_noise.db', (err) => {
  if (err) {
    console.error('数据库连接错误:', err.message);
  } else {
    console.log('已连接到SQLite数据库');
    initDatabase();
  }
});

function initDatabase() {
  db.run(`CREATE TABLE IF NOT EXISTS rotor_params (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    num_blades INTEGER NOT NULL DEFAULT 2,
    radius REAL NOT NULL DEFAULT 0.15,
    rpm REAL NOT NULL DEFAULT 3000,
    pitch REAL NOT NULL DEFAULT 10,
    chord_length REAL NOT NULL DEFAULT 0.02,
    airfoil_lift_coeff REAL NOT NULL DEFAULT 0.8,
    forward_velocity REAL NOT NULL DEFAULT 0,
    trailing_edge_thickness REAL NOT NULL DEFAULT 0.001,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS noise_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rotor_param_id INTEGER,
    observer_x REAL NOT NULL,
    observer_y REAL NOT NULL,
    observer_z REAL NOT NULL,
    spl_db REAL NOT NULL,
    frequency REAL NOT NULL,
    directivity_data TEXT NOT NULL,
    spectrum_data TEXT NOT NULL,
    harmonic_data TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (rotor_param_id) REFERENCES rotor_params (id)
  )`);

  db.all(`PRAGMA table_info(noise_snapshots)`, [], (err, columns) => {
    if (err || !columns) return;
    const colNames = columns.map(c => c.name);
    if (!colNames.includes('spectrum_data')) {
      db.run(`ALTER TABLE noise_snapshots ADD COLUMN spectrum_data TEXT DEFAULT '{}'`);
    }
    if (!colNames.includes('harmonic_data')) {
      db.run(`ALTER TABLE noise_snapshots ADD COLUMN harmonic_data TEXT DEFAULT '{}'`);
    }
  });

  db.all(`PRAGMA table_info(rotor_params)`, [], (err, columns) => {
    if (err || !columns) return;
    const colNames = columns.map(c => c.name);
    if (!colNames.includes('forward_velocity')) {
      db.run(`ALTER TABLE rotor_params ADD COLUMN forward_velocity REAL DEFAULT 0`);
    }
    if (!colNames.includes('trailing_edge_thickness')) {
      db.run(`ALTER TABLE rotor_params ADD COLUMN trailing_edge_thickness REAL DEFAULT 0.001`);
    }
  });

  db.get("SELECT COUNT(*) as count FROM rotor_params", (err, row) => {
    if (err) return;
    if (row.count === 0) {
      const defaultParams = [
        ['默认配置1', 2, 0.15, 3000, 10, 0.02, 0.8, 0, 0.001],
        ['高性能配置', 3, 0.2, 4500, 12, 0.025, 0.9, 10, 0.0015],
        ['静音配置', 4, 0.18, 2500, 8, 0.018, 0.7, 5, 0.0008]
      ];
      const stmt = db.prepare("INSERT INTO rotor_params (name, num_blades, radius, rpm, pitch, chord_length, airfoil_lift_coeff, forward_velocity, trailing_edge_thickness) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
      defaultParams.forEach(params => stmt.run(params));
      stmt.finalize();
      console.log('已插入默认旋翼参数');
    }
  });
}

class AeroacousticsFramework {
  constructor(params, observer) {
    this.params = params;
    this.observer = observer;
    
    this.rho0 = 1.225;
    this.c0 = 343;
    this.p_ref = 2e-5;
    
    this.calculateBasicParameters();
  }

  calculateBasicParameters() {
    const { num_blades, radius, rpm, pitch, chord_length, airfoil_lift_coeff, 
            forward_velocity = 0, trailing_edge_thickness = 0.001 } = this.params;
    const { x, y, z } = this.observer;

    this.omega = (rpm * Math.PI) / 30;
    this.tip_speed = this.omega * radius;
    this.mach_rotor = this.tip_speed / this.c0;
    this.mach_forward = forward_velocity / this.c0;
    this.bpf = (num_blades * rpm) / 60;

    this.r = Math.sqrt(x * x + y * y + z * z);
    this.theta = this.r > 0 ? Math.acos(z / this.r) : Math.PI / 2;
    this.phi = Math.atan2(y, x);

    const avg_radial_pos = 0.7;
    this.local_speed = this.omega * radius * avg_radial_pos;
    this.relative_speed = Math.sqrt(Math.pow(this.local_speed, 2) + Math.pow(forward_velocity, 2) + 
      2 * this.local_speed * forward_velocity * Math.sin(this.theta));
    
    this.mach_relative = this.relative_speed / this.c0;
    this.mach_correction = Math.pow(1 - this.mach_relative * Math.cos(this.theta), -4);

    this.lift_per_blade = 0.5 * this.rho0 * Math.pow(this.relative_speed, 2) * 
      chord_length * airfoil_lift_coeff;
    this.drag_per_blade = this.lift_per_blade * 0.08;
    this.total_lift = this.lift_per_blade * num_blades;
    
    this.thickness_ratio = trailing_edge_thickness / chord_length;
    this.blade_solidity = num_blades * chord_length / (Math.PI * radius);
  }

  calculateFWHNoise() {
    const { num_blades, radius, chord_length } = this.params;
    
    let thickness_amplitude = 0;
    let loading_amplitude = 0;
    
    for (let m = 1; m <= 10; m++) {
      const interblade_factor = this.calculateInterbladePhaseFactor(m);
      const chordwise_factor = this.calculateChordwiseFactor(m);
      const doppler_factor = this.calculateDopplerFactor(m);
      
      thickness_amplitude += Math.pow(interblade_factor * chordwise_factor * doppler_factor, 2);
      
      const loading_factor = this.calculateLoadingFactor(m);
      loading_amplitude += Math.pow(interblade_factor * loading_factor * doppler_factor, 2);
    }
    
    const fwh_thickness = (this.rho0 * Math.pow(this.mach_rotor, 2) * Math.pow(radius, 2) * 
      num_blades * thickness_amplitude * this.mach_correction) / Math.pow(this.r, 2);
    
    const fwh_loading = (this.total_lift * Math.pow(this.relative_speed, 2) * 
      loading_amplitude * this.mach_correction) / 
      (Math.pow(this.r, 2) * Math.pow(this.c0, 2));
    
    return { fwh_thickness, fwh_loading };
  }

  calculateInterbladePhaseFactor(m) {
    const { num_blades } = this.params;
    
    let sum_sin = 0;
    let sum_cos = 0;
    
    for (let b = 0; b < num_blades; b++) {
      const blade_phase = 2 * Math.PI * b / num_blades;
      const retarded_phase = m * num_blades * (blade_phase - 
        this.mach_rotor * Math.sin(this.theta) * Math.sin(this.phi));
      sum_sin += Math.sin(retarded_phase);
      sum_cos += Math.cos(retarded_phase);
    }
    
    const interference = (sum_sin * sum_sin + sum_cos * sum_cos) / (num_blades * num_blades);
    return Math.sqrt(Math.max(interference, 1e-6));
  }

  calculateChordwiseFactor(m) {
    const { chord_length } = this.params;
    const k = m * this.bpf * chord_length / this.c0;
    const integral = Math.sin(k) / k;
    return Math.abs(integral);
  }

  calculateLoadingFactor(m) {
    const lift_slope = 2 * Math.PI;
    const aspect_ratio = 10;
    const aspect_ratio_correction = Math.sqrt(aspect_ratio / (aspect_ratio + 2));
    return lift_slope * aspect_ratio_correction / (m * m);
  }

  calculateDopplerFactor(m) {
    const beta = Math.sqrt(1 - this.mach_relative * this.mach_relative);
    return Math.pow(beta, 2.5) / Math.pow(1 - this.mach_relative * Math.cos(this.theta), 3);
  }

  calculateBladeVortexNoise() {
    const { num_blades, radius, chord_length, airfoil_lift_coeff } = this.params;
    
    const circulation = this.lift_per_blade / (this.rho0 * this.relative_speed);
    const vortex_strength = circulation * this.omega * 0.1;
    
    let bvn_amplitude = 0;
    for (let m = 1; m <= 15; m++) {
      const harmonic_factor = Math.sin(m * Math.PI / num_blades) / (m * Math.PI / num_blades);
      const bvn_decay = 1.0 / (m * Math.sqrt(m));
      bvn_amplitude += Math.pow(harmonic_factor * bvn_decay, 2);
    }
    
    const bvn = (this.rho0 * Math.pow(vortex_strength, 2) * num_blades * 
      Math.pow(radius, 2) * bvn_amplitude * this.mach_correction) / 
      (Math.pow(this.r, 2) * Math.pow(this.c0, 2));
    
    return bvn;
  }

  calculateQuadrupoleNoise() {
    const { num_blades, radius } = this.params;
    
    if (this.mach_relative < 0.3) return 0;
    
    const quadrupole_strength = Math.pow(this.mach_relative, 5) * 
      Math.pow(this.lift_per_blade, 2) / (this.rho0 * Math.pow(this.c0, 2));
    
    const directivity_factor = Math.pow(Math.sin(this.theta), 4) * 
      Math.pow(1 + Math.cos(this.theta), 2);
    
    const quadrupole = (quadrupole_strength * num_blades * Math.pow(radius, 3) * 
      directivity_factor * this.mach_correction) / Math.pow(this.r, 3);
    
    return quadrupole;
  }

  calculateTrailingEdgeCorrection() {
    const { num_blades, chord_length, trailing_edge_thickness = 0.001 } = this.params;
    
    const te_thickness_ratio = trailing_edge_thickness / chord_length;
    const reynolds = this.rho0 * this.relative_speed * chord_length / 1.8e-5;
    const te_noise_factor = Math.pow(te_thickness_ratio, 0.8) * Math.pow(reynolds, 0.2);
    
    let te_correction = 0;
    for (let m = 1; m <= 20; m++) {
      const strouhal = m * this.bpf * trailing_edge_thickness / this.relative_speed;
      const spectral_shape = Math.exp(-Math.pow(strouhal - 0.2, 2) / 0.5);
      te_correction += spectral_shape * te_noise_factor;
    }
    
    return te_correction * 1e-3;
  }

  calculateDirectivity() {
    const { forward_velocity = 0 } = this.params;
    
    const basic_directivity = Math.pow(Math.sin(this.theta), 2) * (1 + Math.cos(this.theta));
    
    let forward_directivity = 1;
    if (forward_velocity > 0) {
      const mach_effect = Math.pow(1 - this.mach_forward * Math.cos(this.theta), -3);
      forward_directivity = Math.min(mach_effect, 10);
    }
    
    const te_directivity = Math.pow(Math.sin(this.theta), 1.5);
    
    return basic_directivity * forward_directivity * te_directivity;
  }

  calculateNoiseComponents() {
    if (this.r < 0.01) {
      return {
        spl: 0, frequency: 0, directivity: 0, spectrum: [], harmonics: [],
        components: { fwh: 0, bvn: 0, quadrupole: 0, te: 0 }
      };
    }

    const { fwh_thickness, fwh_loading } = this.calculateFWHNoise();
    const bvn = this.calculateBladeVortexNoise();
    const quadrupole = this.calculateQuadrupoleNoise();
    const te_correction = this.calculateTrailingEdgeCorrection();
    const directivity = this.calculateDirectivity();

    const total_noise = fwh_thickness + fwh_loading + bvn + quadrupole + te_correction;
    const p_rms = Math.sqrt(total_noise) * directivity * 1e-3;

    const spl_base = 20 * Math.log10(Math.max(p_rms, this.p_ref) / this.p_ref);
    
    const spectrum = [];
    const harmonics = [];
    let total_pressure_squared = 0;
    
    for (let m = 1; m <= 20; m++) {
      const harmonic_factor = Math.sin(m * Math.PI / this.params.num_blades) / (m * Math.PI / this.params.num_blades);
      const harmonic_decay = 1.0 / (m * m);
      const harmonic_amplitude = Math.abs(harmonic_factor) * harmonic_decay;
      const p_harmonic = p_rms * harmonic_amplitude;
      total_pressure_squared += p_harmonic * p_harmonic;
      
      const freq = m * this.bpf;
      const harmonic_spl = 20 * Math.log10(Math.max(p_harmonic, this.p_ref) / this.p_ref);
      
      spectrum.push({
        frequency: freq,
        spl: Math.max(Math.min(harmonic_spl, 120), 20)
      });
      
      harmonics.push({
        order: m,
        frequency: freq,
        spl: Math.max(Math.min(harmonic_spl, 120), 20),
        amplitude: p_harmonic
      });
    }

    const p_total = Math.sqrt(total_pressure_squared);
    const spl = Math.max(20 * Math.log10(Math.max(p_total, this.p_ref) / this.p_ref), 30);

    return {
      spl: Math.min(Math.max(spl, 30), 120),
      frequency: this.bpf,
      directivity: directivity,
      spectrum: spectrum,
      harmonics: harmonics,
      tip_speed: this.tip_speed,
      mach: this.mach_rotor,
      relative_mach: this.mach_relative,
      components: {
        fwh_thickness: fwh_thickness,
        fwh_loading: fwh_loading,
        bvn: bvn,
        quadrupole: quadrupole,
        te_correction: te_correction
      }
    };
  }

  calculateOctaveBands(spectrum, harmonics) {
    const octaveCenters = [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
    const octaveBands = [];
    
    octaveCenters.forEach(centerFreq => {
      const lowerBound = centerFreq / Math.sqrt(2);
      const upperBound = centerFreq * Math.sqrt(2);
      
      let bandPressureSquared = 0;
      let bandCount = 0;
      
      harmonics.forEach(h => {
        if (h.frequency >= lowerBound && h.frequency < upperBound) {
          bandPressureSquared += h.amplitude * h.amplitude;
          bandCount++;
        }
      });
      
      const bandRms = bandCount > 0 ? Math.sqrt(bandPressureSquared) : this.p_ref * 0.1;
      const bandSpl = 20 * Math.log10(Math.max(bandRms, this.p_ref) / this.p_ref);
      
      octaveBands.push({
        frequency: centerFreq,
        spl: Math.max(Math.min(bandSpl, 120), 20),
        harmonic_count: bandCount
      });
    });
    
    return octaveBands;
  }

  generateNoiseReductionSuggestions(components, octaveBands, params) {
    const suggestions = [];
    const totalSpl = 20 * Math.log10(Math.sqrt(
      components.fwh_thickness + components.fwh_loading + components.bvn + 
      components.quadrupole + components.te_correction
    ) / this.p_ref);

    if (components.fwh_thickness > components.fwh_loading * 1.5) {
      suggestions.push({
        type: 'thickness_noise',
        priority: 'high',
        title: '厚度噪声主导',
        description: '厚度噪声占比较高，建议优化桨叶剖面形状',
        suggestion: '使用薄型翼型（相对厚度<12%），采用后掠桨尖设计',
        expected_reduction: '3-6 dB',
        affected_frequencies: '低中频 (125-1000Hz)'
      });
    }

    if (components.fwh_loading > components.fwh_thickness * 1.2) {
      suggestions.push({
        type: 'loading_noise',
        priority: 'high',
        title: '载荷噪声主导',
        description: '载荷噪声占比较高，建议优化气动载荷分布',
        suggestion: '增加桨叶数、降低桨盘载荷、采用负扭转设计',
        expected_reduction: '4-8 dB',
        affected_frequencies: 'BPF及谐波'
      });
    }

    if (components.bvn > (components.fwh_thickness + components.fwh_loading) * 0.3) {
      suggestions.push({
        type: 'blade_vortex',
        priority: 'medium',
        title: '叶片涡噪声显著',
        description: '叶尖涡脱落噪声明显',
        suggestion: '采用桨尖修形（下反/上反）、增加桨尖速度比',
        expected_reduction: '2-5 dB',
        affected_frequencies: '中高频 (500-4000Hz)'
      });
    }

    if (components.quadrupole > 0 && components.quadrupole > components.bvn * 0.5) {
      suggestions.push({
        type: 'quadrupole',
        priority: this.mach_rotor > 0.6 ? 'high' : 'medium',
        title: '四极子噪声显著',
        description: '高马赫数下非线性噪声贡献明显',
        suggestion: '降低桨尖速度（<200m/s）、采用后掠桨尖',
        expected_reduction: '5-10 dB',
        affected_frequencies: '高频 (2000-16000Hz)'
      });
    }

    if (components.te_correction > (components.fwh_thickness + components.fwh_loading) * 0.2) {
      suggestions.push({
        type: 'trailing_edge',
        priority: 'medium',
        title: '后缘噪声显著',
        description: '后缘钝度引起的涡流噪声较大',
        suggestion: '减小后缘厚度（<弦长1%）、采用锯齿形后缘',
        expected_reduction: '3-7 dB',
        affected_frequencies: '中高频 (1000-8000Hz)'
      });
    }

    const highFreqBand = octaveBands.find(b => b.frequency >= 4000);
    if (highFreqBand && highFreqBand.spl > 60) {
      suggestions.push({
        type: 'high_frequency',
        priority: 'low',
        title: '高频噪声超标',
        description: '高频成分可能引起听觉不适',
        suggestion: '增加声衬阻尼材料、优化旋翼罩设计',
        expected_reduction: '2-4 dB',
        affected_frequencies: '高频 (4000-16000Hz)'
      });
    }

    if (params.rpm > 4000) {
      suggestions.push({
        type: 'rpm',
        priority: 'low',
        title: '转速偏高',
        description: '高转速增加所有噪声成分',
        suggestion: '降低转速同时增加桨叶数以维持推力',
        expected_reduction: '6-12 dB',
        affected_frequencies: '全频段'
      });
    }

    suggestions.sort((a, b) => {
      const priorityOrder = { high: 0, medium: 1, low: 2 };
      return priorityOrder[a.priority] - priorityOrder[b.priority];
    });

    return {
      total_spl: Math.min(Math.max(totalSpl, 30), 120),
      dominant_noise: this.getDominantNoiseType(components),
      suggestions: suggestions
    };
  }

  getDominantNoiseType(components) {
    const types = [
      { name: '厚度噪声', value: components.fwh_thickness },
      { name: '载荷噪声', value: components.fwh_loading },
      { name: '叶片涡噪声', value: components.bvn },
      { name: '四极子噪声', value: components.quadrupole },
      { name: '后缘噪声', value: components.te_correction }
    ];
    return types.reduce((max, curr) => curr.value > max.value ? curr : max).name;
  }

  calculateFullAnalysis() {
    const basic = this.calculateNoiseComponents();
    const octaveBands = this.calculateOctaveBands(basic.spectrum, basic.harmonics);
    const reductionAnalysis = this.generateNoiseReductionSuggestions(
      basic.components, octaveBands, this.params
    );
    
    return {
      ...basic,
      octave_bands: octaveBands,
      noise_analysis: reductionAnalysis
    };
  }
}

function calculateNoise(params, observer) {
  const framework = new AeroacousticsFramework(params, observer);
  return framework.calculateNoiseComponents();
}

function calculateFullNoiseAnalysis(params, observer) {
  const framework = new AeroacousticsFramework(params, observer);
  return framework.calculateFullAnalysis();
}

app.get('/api/rotor-params', (req, res) => {
  db.all("SELECT * FROM rotor_params ORDER BY created_at DESC", [], (err, rows) => {
    if (err) {
      res.status(500).json({ error: err.message });
      return;
    }
    res.json(rows);
  });
});

app.get('/api/rotor-params/:id', (req, res) => {
  db.get("SELECT * FROM rotor_params WHERE id = ?", [req.params.id], (err, row) => {
    if (err) {
      res.status(500).json({ error: err.message });
      return;
    }
    res.json(row);
  });
});

app.post('/api/rotor-params', (req, res) => {
  const { name, num_blades, radius, rpm, pitch, chord_length, airfoil_lift_coeff, forward_velocity = 0, trailing_edge_thickness = 0.001 } = req.body;
  db.run(
    "INSERT INTO rotor_params (name, num_blades, radius, rpm, pitch, chord_length, airfoil_lift_coeff, forward_velocity, trailing_edge_thickness) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [name, num_blades, radius, rpm, pitch, chord_length, airfoil_lift_coeff, forward_velocity, trailing_edge_thickness],
    function(err) {
      if (err) {
        res.status(500).json({ error: err.message });
        return;
      }
      res.json({ id: this.lastID });
    }
  );
});

app.put('/api/rotor-params/:id', (req, res) => {
  const { name, num_blades, radius, rpm, pitch, chord_length, airfoil_lift_coeff, forward_velocity = 0, trailing_edge_thickness = 0.001 } = req.body;
  db.run(
    "UPDATE rotor_params SET name = ?, num_blades = ?, radius = ?, rpm = ?, pitch = ?, chord_length = ?, airfoil_lift_coeff = ?, forward_velocity = ?, trailing_edge_thickness = ? WHERE id = ?",
    [name, num_blades, radius, rpm, pitch, chord_length, airfoil_lift_coeff, forward_velocity, trailing_edge_thickness, req.params.id],
    function(err) {
      if (err) {
        res.status(500).json({ error: err.message });
        return;
      }
      res.json({ updated: this.changes });
    }
  );
});

app.delete('/api/rotor-params/:id', (req, res) => {
  db.run("DELETE FROM rotor_params WHERE id = ?", [req.params.id], function(err) {
    if (err) {
      res.status(500).json({ error: err.message });
      return;
    }
    res.json({ deleted: this.changes });
  });
});

app.post('/api/calculate-noise', (req, res) => {
  const { params, observer } = req.body;
  const result = calculateNoise(params, observer);
  res.json(result);
});

app.post('/api/calculate-noise-full', (req, res) => {
  const { params, observer } = req.body;
  const result = calculateFullNoiseAnalysis(params, observer);
  res.json(result);
});

app.post('/api/calculate-directivity', (req, res) => {
  const { params, distance } = req.body;
  const angles = [];
  const splValues = [];

  for (let i = 0; i <= 36; i++) {
    const theta = (i * 10 * Math.PI) / 180;
    const observer = {
      x: distance * Math.sin(theta),
      y: 0,
      z: distance * Math.cos(theta)
    };
    const result = calculateNoise(params, observer);
    angles.push(i * 10);
    splValues.push(result.spl);
  }

  res.json({ angles, splValues });
});

app.get('/api/snapshots', (req, res) => {
  db.all(`
    SELECT ns.*, rp.name as rotor_name 
    FROM noise_snapshots ns 
    LEFT JOIN rotor_params rp ON ns.rotor_param_id = rp.id 
    ORDER BY ns.created_at DESC
  `, [], (err, rows) => {
    if (err) {
      res.status(500).json({ error: err.message });
      return;
    }
    res.json(rows.map(row => ({
      ...row,
      directivity_data: row.directivity_data ? JSON.parse(row.directivity_data) : {},
      spectrum_data: row.spectrum_data ? JSON.parse(row.spectrum_data) : [],
      harmonic_data: row.harmonic_data ? JSON.parse(row.harmonic_data) : []
    })));
  });
});

app.post('/api/snapshots', (req, res) => {
  const { rotor_param_id, observer_x, observer_y, observer_z, spl_db, frequency, directivity_data, spectrum_data = [], harmonic_data = [] } = req.body;
  db.run(
    "INSERT INTO noise_snapshots (rotor_param_id, observer_x, observer_y, observer_z, spl_db, frequency, directivity_data, spectrum_data, harmonic_data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [rotor_param_id, observer_x, observer_y, observer_z, spl_db, frequency, JSON.stringify(directivity_data), JSON.stringify(spectrum_data), JSON.stringify(harmonic_data)],
    function(err) {
      if (err) {
        res.status(500).json({ error: err.message });
        return;
      }
      res.json({ id: this.lastID });
    }
  );
});

app.delete('/api/snapshots/:id', (req, res) => {
  db.run("DELETE FROM noise_snapshots WHERE id = ?", [req.params.id], function(err) {
    if (err) {
      res.status(500).json({ error: err.message });
      return;
    }
    res.json({ deleted: this.changes });
  });
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`服务器运行在 http://localhost:${PORT}`);
});

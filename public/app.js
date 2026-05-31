class DroneNoiseSimulator {
    constructor() {
        this.canvas = document.getElementById('mainCanvas');
        this.ctx = this.canvas.getContext('2d');
        this.dirCanvas = document.getElementById('directivityCanvas');
        this.dirCtx = this.dirCanvas.getContext('2d');
        this.specCanvas = document.getElementById('spectrumCanvas');
        this.specCtx = this.specCanvas.getContext('2d');
        this.octCanvas = document.getElementById('octaveCanvas');
        this.octCtx = this.octCanvas.getContext('2d');

        this.params = {
            name: '自定义配置',
            num_blades: 2,
            radius: 0.15,
            rpm: 3000,
            pitch: 10,
            chord_length: 0.02,
            airfoil_lift_coeff: 0.8,
            forward_velocity: 0,
            trailing_edge_thickness: 0.001
        };

        this.observer = { x: 1, y: 0, z: 1 };
        this.currentView = 'side';
        this.rotationAngle = 0;
        this.vortices = [];
        this.noiseField = [];
        this.directivityData = { angles: [], splValues: [] };
        this.currentNoiseResult = { spl: 0, frequency: 0, directivity: 0, spectrum: [], harmonics: [], octave_bands: [], noise_analysis: null };
        this.savedConfigs = [];
        this.snapshots = [];
        this.showVortices = true;
        this.showNoiseCloud = true;
        this.showDirectivity = true;
        this.scale = 200;
        this.centerX = this.canvas.width / 2;
        this.centerY = this.canvas.height / 2;

        this.audioContext = null;
        this.audioNodes = null;
        this.isPlaying = false;
        this.volume = 0.5;

        this.init();
    }

    init() {
        this.setupEventListeners();
        this.loadSavedConfigs();
        this.loadSnapshots();
        this.calculateNoise();
        this.calculateDirectivity();
        this.generateNoiseField();
        this.animate();
    }

    setupEventListeners() {
        const sliders = ['numBlades', 'radius', 'rpm', 'pitch', 'chord', 'liftCoeff', 'forwardVel', 'teThickness'];
        const paramMap = {
            numBlades: 'num_blades',
            radius: 'radius',
            rpm: 'rpm',
            pitch: 'pitch',
            chord: 'chord_length',
            liftCoeff: 'airfoil_lift_coeff',
            forwardVel: 'forward_velocity',
            teThickness: 'trailing_edge_thickness'
        };

        sliders.forEach(id => {
            const slider = document.getElementById(id);
            const valueSpan = document.getElementById(id + 'Value');
            slider.addEventListener('input', (e) => {
                const value = parseFloat(e.target.value);
                let decimals = 0;
                let displayValue = value;
                let paramValue = value;
                
                if (id === 'liftCoeff') { decimals = 2; }
                else if (id === 'chord') { decimals = 3; }
                else if (id === 'radius') { decimals = 2; }
                else if (id === 'numBlades') { decimals = 0; }
                else if (id === 'teThickness') { 
                    decimals = 1; 
                    paramValue = value / 1000;
                }
                else { decimals = 0; }
                
                valueSpan.textContent = displayValue.toFixed(decimals);
                this.params[paramMap[id]] = paramValue;
                this.onParamsChange();
            });
        });

        const observerSliders = ['obsX', 'obsY', 'obsZ'];
        observerSliders.forEach(id => {
            const slider = document.getElementById(id);
            const valueSpan = document.getElementById(id + 'Value');
            const axis = id.toLowerCase().replace('obs', '');
            slider.addEventListener('input', (e) => {
                const value = parseFloat(e.target.value);
                valueSpan.textContent = value.toFixed(1);
                this.observer[axis] = value;
                this.onParamsChange();
            });
        });

        document.getElementById('configName').addEventListener('input', (e) => {
            this.params.name = e.target.value;
        });

        document.getElementById('showVortices').addEventListener('change', (e) => {
            this.showVortices = e.target.checked;
        });

        document.getElementById('showNoiseCloud').addEventListener('change', (e) => {
            this.showNoiseCloud = e.target.checked;
        });

        document.getElementById('showDirectivity').addEventListener('change', (e) => {
            this.showDirectivity = e.target.checked;
        });

        document.getElementById('viewTop').addEventListener('click', () => this.setView('top'));
        document.getElementById('viewSide').addEventListener('click', () => this.setView('side'));
        document.getElementById('view3d').addEventListener('click', () => this.setView('3d'));

        document.getElementById('saveConfig').addEventListener('click', () => this.saveConfig());
        document.getElementById('loadConfig').addEventListener('click', () => this.showConfigModal());
        document.getElementById('takeSnapshot').addEventListener('click', () => this.takeSnapshot());

        document.getElementById('closeModal').addEventListener('click', () => {
            document.getElementById('configModal').classList.add('hidden');
        });

        document.getElementById('configModal').addEventListener('click', (e) => {
            if (e.target.id === 'configModal') {
                document.getElementById('configModal').classList.add('hidden');
            }
        });

        document.getElementById('playAudio').addEventListener('click', () => this.startAudio());
        document.getElementById('stopAudio').addEventListener('click', () => this.stopAudio());
        document.getElementById('volume').addEventListener('input', (e) => {
            this.volume = e.target.value / 100;
            document.getElementById('volumeValue').textContent = e.target.value;
            if (this.audioNodes && this.audioNodes.gain) {
                this.audioNodes.gain.gain.value = this.volume * 0.1;
            }
        });
    }

    setView(view) {
        this.currentView = view;
        document.querySelectorAll('.view-controls .btn-sm').forEach(btn => {
            btn.classList.remove('active');
        });
        document.getElementById('view' + view.charAt(0).toUpperCase() + view.slice(1)).classList.add('active');
        this.generateNoiseField();
    }

    async calculateNoise() {
        try {
            const response = await fetch('/api/calculate-noise-full', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    params: this.params,
                    observer: this.observer
                })
            });
            
            const result = await response.json();
            this.currentNoiseResult = result;
            this.updateResultsDisplay();
            this.updateOctaveDisplay();
            this.updateNoiseAnalysis();
            
            if (this.isPlaying) {
                this.updateAudio();
            }
        } catch (err) {
            console.error('计算噪声失败:', err);
        }
    }

    calculateDirectivity() {
        const distance = 2;
        const angles = [];
        const splValues = [];

        for (let i = 0; i <= 36; i++) {
            const theta = (i * 10 * Math.PI) / 180;
            const observer = {
                x: distance * Math.sin(theta),
                y: 0,
                z: distance * Math.cos(theta)
            };

            const { num_blades, radius, rpm, chord_length, airfoil_lift_coeff, forward_velocity = 0 } = this.params;
            const omega = (rpm * Math.PI) / 30;
            const tip_speed = omega * radius;
            const mach_rotor = tip_speed / 343;
            const r = Math.sqrt(observer.x * observer.x + observer.y * observer.y + observer.z * observer.z);
            const theta_ang = Math.acos(observer.z / r);
            
            const avg_radial_pos = 0.7;
            const local_speed = omega * radius * avg_radial_pos;
            const relative_speed = Math.sqrt(Math.pow(local_speed, 2) + Math.pow(forward_velocity, 2) + 
                2 * local_speed * forward_velocity * Math.sin(theta_ang));
            
            const mach_relative = relative_speed / 343;
            const mach_correction = Math.pow(1 - mach_relative * Math.cos(theta_ang), -4);
            
            const lift = 0.5 * 1.225 * Math.pow(relative_speed, 2) * chord_length * airfoil_lift_coeff * num_blades;
            
            let thickness_noise = 0;
            let loading_noise = 0;
            
            for (let m = 1; m <= 5; m++) {
                const phase_factor = Math.sin(m * Math.PI) / (m * Math.PI);
                thickness_noise += (2 * Math.pow(mach_rotor, 2) * Math.pow(radius, 2) * 
                    Math.pow(phase_factor, 2) * mach_correction) / Math.pow(r, 2);
                loading_noise += (lift * Math.pow(relative_speed, 2) * 
                    Math.pow(phase_factor, 2) * mach_correction * num_blades) / 
                    (Math.pow(r, 2) * Math.pow(343, 2));
            }
            
            const directivity = Math.pow(Math.sin(theta_ang), 2) * (1 + Math.cos(theta_ang));
            const p_rms = Math.sqrt((thickness_noise + loading_noise) * Math.pow(directivity, 2)) * 1e-3;
            const p_ref = 2e-5;
            const spl = 20 * Math.log10(Math.max(p_rms, p_ref) / p_ref);

            angles.push(i * 10);
            splValues.push(Math.min(Math.max(spl, 30), 120));
        }

        this.directivityData = { angles, splValues };
    }

    generateNoiseField() {
        this.noiseField = [];
        const resolution = 40;
        const size = 5;

        for (let i = 0; i < resolution; i++) {
            for (let j = 0; j < resolution; j++) {
                let x, y, z;
                if (this.currentView === 'top') {
                    x = (i / resolution - 0.5) * size * 2;
                    y = (j / resolution - 0.5) * size * 2;
                    z = 0.1;
                } else if (this.currentView === 'side') {
                    x = (i / resolution - 0.5) * size * 2;
                    y = 0;
                    z = (j / resolution - 0.5) * size * 2;
                } else {
                    x = (i / resolution - 0.5) * size * 2;
                    y = (j / resolution - 0.5) * size * 2;
                    z = 1;
                }

                const r = Math.sqrt(x * x + y * y + z * z);
                if (r < 0.01) continue;

                const { num_blades, radius, rpm, chord_length, airfoil_lift_coeff, forward_velocity = 0 } = this.params;
                const omega = (rpm * Math.PI) / 30;
                const tip_speed = omega * radius;
                const mach_rotor = tip_speed / 343;
                const theta = Math.acos(z / r);
                
                const avg_radial_pos = 0.7;
                const local_speed = omega * radius * avg_radial_pos;
                const relative_speed = Math.sqrt(Math.pow(local_speed, 2) + Math.pow(forward_velocity, 2) + 
                    2 * local_speed * forward_velocity * Math.sin(theta));
                
                const mach_relative = relative_speed / 343;
                const mach_correction = Math.pow(1 - mach_relative * Math.cos(theta), -4);
                
                const lift = 0.5 * 1.225 * Math.pow(relative_speed, 2) * chord_length * airfoil_lift_coeff * num_blades;
                const thickness_noise = (2 * Math.pow(mach_rotor, 2) * Math.pow(radius, 2) * num_blades * mach_correction) / Math.pow(r, 2);
                const loading_noise = (lift * Math.pow(relative_speed, 2) * num_blades) / (Math.pow(r, 2) * Math.pow(343, 2));
                const directivity = Math.pow(Math.sin(theta), 2) * (1 + Math.cos(theta));
                const p_rms = Math.sqrt(thickness_noise + loading_noise) * directivity * 1e-3;
                const p_ref = 2e-5;
                const spl = 20 * Math.log10(Math.max(p_rms, p_ref) / p_ref);

                this.noiseField.push({
                    x, y, z,
                    spl: Math.min(Math.max(spl, 30), 120)
                });
            }
        }
    }

    updateResultsDisplay() {
        document.getElementById('splResult').textContent = this.currentNoiseResult.spl.toFixed(1) + ' dB';
        document.getElementById('freqResult').textContent = this.currentNoiseResult.frequency.toFixed(0) + ' Hz';
        document.getElementById('dirResult').textContent = this.currentNoiseResult.directivity.toFixed(3);
        document.getElementById('tipSpeedResult').textContent = this.currentNoiseResult.tip_speed.toFixed(1) + ' m/s';
        document.getElementById('machResult').textContent = this.currentNoiseResult.mach.toFixed(3);
    }

    updateOctaveDisplay() {
        if (!this.currentNoiseResult.octave_bands) return;
        
        const ctx = this.octCtx;
        const canvas = this.octCanvas;
        const width = canvas.width;
        const height = canvas.height;
        
        ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
        ctx.fillRect(0, 0, width, height);
        
        const bands = this.currentNoiseResult.octave_bands;
        const barWidth = (width - 60) / bands.length - 4;
        const maxSpl = 100;
        const minSpl = 20;
        
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
        ctx.lineWidth = 1;
        for (let i = 0; i <= 4; i++) {
            const y = 20 + (height - 40) * i / 4;
            ctx.beginPath();
            ctx.moveTo(40, y);
            ctx.lineTo(width - 10, y);
            ctx.stroke();
        }
        
        ctx.fillStyle = '#8892b0';
        ctx.font = '10px Arial';
        ctx.textAlign = 'right';
        for (let i = 0; i <= 4; i++) {
            const spl = maxSpl - (maxSpl - minSpl) * i / 4;
            const y = 20 + (height - 40) * i / 4;
            ctx.fillText(spl.toFixed(0) + ' dB', 35, y + 4);
        }
        
        bands.forEach((band, i) => {
            const x = 45 + i * (barWidth + 4);
            const barHeight = ((band.spl - minSpl) / (maxSpl - minSpl)) * (height - 40);
            const y = height - 20 - barHeight;
            
            const gradient = ctx.createLinearGradient(x, y, x, height - 20);
            gradient.addColorStop(0, '#00d4ff');
            gradient.addColorStop(1, '#0099ff');
            
            ctx.fillStyle = gradient;
            ctx.fillRect(x, y, barWidth, barHeight);
            
            ctx.fillStyle = '#8892b0';
            ctx.font = '9px Arial';
            ctx.textAlign = 'center';
            const label = band.frequency >= 1000 ? (band.frequency / 1000) + 'k' : band.frequency.toFixed(0);
            ctx.fillText(label, x + barWidth / 2, height - 5);
        });
    }

    updateNoiseAnalysis() {
        if (!this.currentNoiseResult.noise_analysis) return;
        
        const analysis = this.currentNoiseResult.noise_analysis;
        
        document.getElementById('analysisSpl').textContent = analysis.total_spl.toFixed(1) + ' dB';
        document.getElementById('analysisDominant').textContent = analysis.dominant_noise;
        
        const suggestionsContainer = document.getElementById('suggestionsList');
        suggestionsContainer.innerHTML = '';
        
        analysis.suggestions.forEach(suggestion => {
            const item = document.createElement('div');
            item.className = `suggestion-item priority-${suggestion.priority}`;
            
            const priorityLabels = { high: '高', medium: '中', low: '低' };
            
            item.innerHTML = `
                <div class="suggestion-title">
                    <span class="priority-badge ${suggestion.priority}">${priorityLabels[suggestion.priority]}</span>
                    ${suggestion.title}
                </div>
                <div class="suggestion-desc">${suggestion.description}</div>
                <div class="suggestion-action">💡 ${suggestion.suggestion}</div>
                <div class="suggestion-meta">
                    <span>预期降噪: ${suggestion.expected_reduction}</span>
                    <span>影响频段: ${suggestion.affected_frequencies}</span>
                </div>
            `;
            
            suggestionsContainer.appendChild(item);
        });
    }

    initAudio() {
        if (!this.audioContext) {
            this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
        }
    }

    startAudio() {
        this.initAudio();
        
        if (this.audioContext.state === 'suspended') {
            this.audioContext.resume();
        }
        
        this.stopAudio();
        this.isPlaying = true;
        this.createNoiseSound();
        
        document.getElementById('playAudio').classList.add('active');
    }

    stopAudio() {
        this.isPlaying = false;
        
        if (this.audioNodes) {
            if (this.audioNodes.oscillators) {
                this.audioNodes.oscillators.forEach(osc => {
                    try { osc.stop(); } catch(e) {}
                });
            }
            if (this.audioNodes.noiseSource) {
                try { this.audioNodes.noiseSource.stop(); } catch(e) {}
            }
            if (this.audioNodes.gain) {
                this.audioNodes.gain.disconnect();
            }
            this.audioNodes = null;
        }
        
        document.getElementById('playAudio').classList.remove('active');
    }

    createNoiseSound() {
        if (!this.audioContext || !this.isPlaying) return;
        
        const oscillators = [];
        const gainNode = this.audioContext.createGain();
        gainNode.gain.value = this.volume * 0.1;
        
        const harmonics = this.currentNoiseResult.harmonics || [];
        
        harmonics.slice(0, 8).forEach((harmonic, index) => {
            const osc = this.audioContext.createOscillator();
            const oscGain = this.audioContext.createGain();
            
            osc.type = 'sine';
            osc.frequency.value = harmonic.frequency;
            
            const normalizedAmp = harmonic.amplitude / (2e-5 * Math.pow(10, 60 / 20));
            oscGain.gain.value = normalizedAmp * 0.5 / (index + 1);
            
            osc.connect(oscGain);
            oscGain.connect(gainNode);
            osc.start();
            
            oscillators.push(osc);
        });
        
        const bufferSize = 2 * this.audioContext.sampleRate;
        const noiseBuffer = this.audioContext.createBuffer(1, bufferSize, this.audioContext.sampleRate);
        const output = noiseBuffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) {
            output[i] = Math.random() * 2 - 1;
        }
        
        const noiseSource = this.audioContext.createBufferSource();
        noiseSource.buffer = noiseBuffer;
        noiseSource.loop = true;
        
        const noiseGain = this.audioContext.createGain();
        noiseGain.gain.value = this.volume * 0.05;
        
        const filter = this.audioContext.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 2000;
        
        noiseSource.connect(filter);
        filter.connect(noiseGain);
        noiseGain.connect(gainNode);
        noiseSource.start();
        
        gainNode.connect(this.audioContext.destination);
        
        this.audioNodes = {
            oscillators: oscillators,
            noiseSource: noiseSource,
            gain: gainNode
        };
    }

    updateAudio() {
        if (this.isPlaying) {
            this.createNoiseSound();
        }
    }

    onParamsChange() {
        this.calculateNoise();
        this.calculateDirectivity();
        this.generateNoiseField();
    }

    updateVortices() {
        const { num_blades, radius, rpm, forward_velocity = 0 } = this.params;
        const omega = (rpm * Math.PI) / 30;

        if (Math.random() < 0.3) {
            for (let i = 0; i < num_blades; i++) {
                const angle = this.rotationAngle + (i * 2 * Math.PI / num_blades);
                const tipX = Math.cos(angle) * radius;
                const tipY = Math.sin(angle) * radius;

                this.vortices.push({
                    x: tipX,
                    y: tipY,
                    z: -0.05,
                    vx: -Math.sin(angle) * 0.5,
                    vy: Math.cos(angle) * 0.5,
                    vz: -0.2 - forward_velocity * 0.01,
                    strength: 0.5 + Math.random() * 0.5,
                    life: 1,
                    decay: 0.01 + Math.random() * 0.01
                });
            }
        }

        this.vortices = this.vortices.filter(v => {
            v.x += v.vx * 0.016;
            v.y += v.vy * 0.016;
            v.z += v.vz * 0.016;
            v.life -= v.decay;
            return v.life > 0;
        });
    }

    project(x, y, z) {
        if (this.currentView === 'top') {
            return {
                x: this.centerX + x * this.scale,
                y: this.centerY + y * this.scale
            };
        } else if (this.currentView === 'side') {
            return {
                x: this.centerX + x * this.scale,
                y: this.centerY - z * this.scale
            };
        } else {
            const angle = Math.PI / 6;
            const cosA = Math.cos(angle);
            const sinA = Math.sin(angle);
            return {
                x: this.centerX + (x * cosA - y * cosA) * this.scale,
                y: this.centerY + (x * sinA + y * sinA - z * 1.2) * this.scale
            };
        }
    }

    drawRotor() {
        const { num_blades, radius, pitch, rpm } = this.params;
        const center = this.project(0, 0, 0);
        const omega = (rpm * Math.PI) / 30;
        const speedFactor = Math.min(omega / 200, 1);

        const rotorDiskRadius = radius * this.scale;

        if (speedFactor > 0.2) {
            for (let layer = 0; layer < 3; layer++) {
                const layerRadius = rotorDiskRadius * (0.8 + layer * 0.1);
                const layerOpacity = (0.15 - layer * 0.04) * speedFactor;
                
                this.ctx.beginPath();
                this.ctx.arc(center.x, center.y, layerRadius, 0, Math.PI * 2);
                const gradient = this.ctx.createRadialGradient(
                    center.x, center.y, 0,
                    center.x, center.y, layerRadius
                );
                gradient.addColorStop(0, `rgba(0, 200, 255, 0)`);
                gradient.addColorStop(0.7, `rgba(0, 200, 255, ${layerOpacity * 0.5})`);
                gradient.addColorStop(1, `rgba(0, 200, 255, ${layerOpacity})`);
                this.ctx.fillStyle = gradient;
                this.ctx.fill();
            }
        }

        this.ctx.beginPath();
        this.ctx.arc(center.x, center.y, 10, 0, Math.PI * 2);
        const hubGradient = this.ctx.createRadialGradient(
            center.x - 3, center.y - 3, 0,
            center.x, center.y, 10
        );
        hubGradient.addColorStop(0, '#555');
        hubGradient.addColorStop(1, '#222');
        this.ctx.fillStyle = hubGradient;
        this.ctx.fill();
        this.ctx.strokeStyle = '#00d4ff';
        this.ctx.lineWidth = 2;
        this.ctx.stroke();

        for (let i = 0; i < num_blades; i++) {
            const angle = this.rotationAngle + (i * 2 * Math.PI / num_blades);
            const pitchRad = (pitch * Math.PI) / 180;

            const tipX = Math.cos(angle) * radius;
            const tipY = Math.sin(angle) * radius;
            const tipZ = Math.sin(pitchRad) * radius * 0.1;

            const rootOffset = 0.02;
            const rootX = Math.cos(angle) * rootOffset;
            const rootY = Math.sin(angle) * rootOffset;
            const rootZ = 0;

            const perpX = -Math.sin(angle) * this.params.chord_length / 2;
            const perpY = Math.cos(angle) * this.params.chord_length / 2;

            const p1 = this.project(rootX + perpX, rootY + perpY, rootZ);
            const p2 = this.project(tipX + perpX * 0.5, tipY + perpY * 0.5, tipZ);
            const p3 = this.project(tipX - perpX * 0.5, tipY - perpY * 0.5, tipZ);
            const p4 = this.project(rootX - perpX, rootY - perpY, rootZ);

            this.ctx.beginPath();
            this.ctx.moveTo(p1.x, p1.y);
            this.ctx.lineTo(p2.x, p2.y);
            this.ctx.lineTo(p3.x, p3.y);
            this.ctx.lineTo(p4.x, p4.y);
            this.ctx.closePath();

            const bladeGradient = this.ctx.createLinearGradient(p1.x, p1.y, p2.x, p2.y);
            bladeGradient.addColorStop(0, '#4a4a4a');
            bladeGradient.addColorStop(0.5, '#6a6a6a');
            bladeGradient.addColorStop(1, '#5a5a5a');
            this.ctx.fillStyle = bladeGradient;
            this.ctx.fill();
            this.ctx.strokeStyle = '#888';
            this.ctx.lineWidth = 1;
            this.ctx.stroke();

            this.ctx.beginPath();
            this.ctx.moveTo(p2.x, p2.y);
            this.ctx.lineTo(p3.x, p3.y);
            const teGradient = this.ctx.createLinearGradient(p2.x, p2.y, p3.x, p3.y);
            teGradient.addColorStop(0, 'rgba(255, 100, 100, 0.3)');
            teGradient.addColorStop(0.5, 'rgba(255, 150, 100, 0.5)');
            teGradient.addColorStop(1, 'rgba(255, 100, 100, 0.3)');
            this.ctx.strokeStyle = teGradient;
            this.ctx.lineWidth = 3;
            this.ctx.stroke();
        }

        if (speedFactor > 0.3) {
            for (let i = 0; i < num_blades; i++) {
                const trailAngle = this.rotationAngle + (i * 2 * Math.PI / num_blades) - speedFactor * 0.3;
                const trailTipX = Math.cos(trailAngle) * radius;
                const trailTipY = Math.sin(trailAngle) * radius;
                const trailProj = this.project(trailTipX, trailTipY, 0);
                
                this.ctx.beginPath();
                this.ctx.moveTo(center.x, center.y);
                this.ctx.lineTo(trailProj.x, trailProj.y);
                this.ctx.strokeStyle = `rgba(0, 200, 255, ${speedFactor * 0.15})`;
                this.ctx.lineWidth = 2;
                this.ctx.stroke();
            }
        }
    }

    drawNoiseCloud() {
        if (!this.showNoiseCloud) return;

        const cellSize = this.canvas.width / 35;
        const time = Date.now() / 1000;

        this.noiseField.forEach(point => {
            const proj = this.project(point.x, point.y, point.z);
            const normalizedSpl = (point.spl - 30) / 90;
            const pulse = 0.9 + Math.sin(time * 2 + point.x * 3 + point.y * 2) * 0.1;
            const adjustedSpl = Math.min(1, normalizedSpl * pulse);

            let r, g, b;
            if (adjustedSpl < 0.25) {
                const t = adjustedSpl / 0.25;
                r = Math.floor(0 + t * 50);
                g = Math.floor(150 + t * 105);
                b = Math.floor(255);
            } else if (adjustedSpl < 0.5) {
                const t = (adjustedSpl - 0.25) / 0.25;
                r = Math.floor(50 + t * 205);
                g = Math.floor(255);
                b = Math.floor(255 - t * 200);
            } else if (adjustedSpl < 0.75) {
                const t = (adjustedSpl - 0.5) / 0.25;
                r = Math.floor(255);
                g = Math.floor(255 - t * 100);
                b = Math.floor(55 - t * 55);
            } else {
                const t = (adjustedSpl - 0.75) / 0.25;
                r = Math.floor(255);
                g = Math.floor(155 - t * 105);
                b = Math.floor(0);
            }

            const size = cellSize * (0.8 + adjustedSpl * 0.4);
            const alpha = 0.15 + adjustedSpl * 0.35;

            const gradient = this.ctx.createRadialGradient(
                proj.x, proj.y, 0,
                proj.x, proj.y, size / 2
            );
            gradient.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${alpha})`);
            gradient.addColorStop(0.6, `rgba(${r}, ${g}, ${b}, ${alpha * 0.6})`);
            gradient.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);

            this.ctx.fillStyle = gradient;
            this.ctx.beginPath();
            this.ctx.arc(proj.x, proj.y, size / 2, 0, Math.PI * 2);
            this.ctx.fill();
        });

        const center = this.project(0, 0, 0);
        const radius = this.params.radius * this.scale * 1.5;
        const coreGlow = this.ctx.createRadialGradient(
            center.x, center.y, 0,
            center.x, center.y, radius
        );
        const coreIntensity = (this.currentNoiseResult.spl - 30) / 90;
        coreGlow.addColorStop(0, `rgba(255, 200, 100, ${coreIntensity * 0.15})`);
        coreGlow.addColorStop(0.5, `rgba(255, 150, 50, ${coreIntensity * 0.08})`);
        coreGlow.addColorStop(1, 'rgba(255, 100, 0, 0)');
        this.ctx.fillStyle = coreGlow;
        this.ctx.beginPath();
        this.ctx.arc(center.x, center.y, radius, 0, Math.PI * 2);
        this.ctx.fill();
    }

    drawVortices() {
        if (!this.showVortices) return;

        this.vortices.forEach(v => {
            const proj = this.project(v.x, v.y, v.z);
            const size = 5 + v.strength * 15 * v.life;

            const gradient = this.ctx.createRadialGradient(proj.x, proj.y, 0, proj.x, proj.y, size);
            gradient.addColorStop(0, `rgba(255, 255, 255, ${v.life * 0.8})`);
            gradient.addColorStop(0.5, `rgba(100, 200, 255, ${v.life * 0.4})`);
            gradient.addColorStop(1, `rgba(0, 150, 255, 0)`);

            this.ctx.beginPath();
            this.ctx.arc(proj.x, proj.y, size, 0, Math.PI * 2);
            this.ctx.fillStyle = gradient;
            this.ctx.fill();
        });
    }

    drawObserver() {
        const proj = this.project(this.observer.x, this.observer.y, this.observer.z);

        this.ctx.beginPath();
        this.ctx.arc(proj.x, proj.y, 10, 0, Math.PI * 2);
        this.ctx.fillStyle = '#ff6b6b';
        this.ctx.fill();
        this.ctx.strokeStyle = '#fff';
        this.ctx.lineWidth = 2;
        this.ctx.stroke();

        this.ctx.fillStyle = '#fff';
        this.ctx.font = '12px Arial';
        this.ctx.textAlign = 'center';
        this.ctx.fillText('观测点', proj.x, proj.y - 15);

        const center = this.project(0, 0, 0);
        this.ctx.beginPath();
        this.ctx.setLineDash([5, 5]);
        this.ctx.moveTo(center.x, center.y);
        this.ctx.lineTo(proj.x, proj.y);
        this.ctx.strokeStyle = 'rgba(255, 107, 107, 0.5)';
        this.ctx.lineWidth = 1;
        this.ctx.stroke();
        this.ctx.setLineDash([]);
    }

    drawDirectivity() {
        if (!this.showDirectivity) return;

        const { angles, splValues } = this.directivityData;
        if (angles.length === 0) return;

        const center = this.project(0, 0, 0);
        const maxRadius = 150;
        const minSpl = Math.min(...splValues);
        const maxSpl = Math.max(...splValues);

        this.ctx.beginPath();
        for (let i = 0; i < angles.length; i++) {
            const theta = (angles[i] - 90) * Math.PI / 180;
            const normalized = (splValues[i] - minSpl) / (maxSpl - minSpl + 0.01);
            const r = normalized * maxRadius;

            const x = center.x + Math.cos(theta) * r;
            const y = center.y + Math.sin(theta) * r;

            if (i === 0) {
                this.ctx.moveTo(x, y);
            } else {
                this.ctx.lineTo(x, y);
            }
        }
        this.ctx.closePath();
        this.ctx.fillStyle = 'rgba(0, 212, 255, 0.2)';
        this.ctx.fill();
        this.ctx.strokeStyle = 'rgba(0, 212, 255, 0.6)';
        this.ctx.lineWidth = 2;
        this.ctx.stroke();
    }

    drawGrid() {
        this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
        this.ctx.lineWidth = 1;

        const gridSize = 1;
        const gridCount = 5;

        for (let i = -gridCount; i <= gridCount; i++) {
            if (this.currentView === 'top') {
                const p1 = this.project(i * gridSize, -gridCount * gridSize, 0);
                const p2 = this.project(i * gridSize, gridCount * gridSize, 0);
                this.ctx.beginPath();
                this.ctx.moveTo(p1.x, p1.y);
                this.ctx.lineTo(p2.x, p2.y);
                this.ctx.stroke();

                const p3 = this.project(-gridCount * gridSize, i * gridSize, 0);
                const p4 = this.project(gridCount * gridSize, i * gridSize, 0);
                this.ctx.beginPath();
                this.ctx.moveTo(p3.x, p3.y);
                this.ctx.lineTo(p4.x, p4.y);
                this.ctx.stroke();
            } else {
                const p1 = this.project(i * gridSize, 0, -gridCount * gridSize);
                const p2 = this.project(i * gridSize, 0, gridCount * gridSize);
                this.ctx.beginPath();
                this.ctx.moveTo(p1.x, p1.y);
                this.ctx.lineTo(p2.x, p2.y);
                this.ctx.stroke();

                const p3 = this.project(-gridCount * gridSize, 0, i * gridSize);
                const p4 = this.project(gridCount * gridSize, 0, i * gridSize);
                this.ctx.beginPath();
                this.ctx.moveTo(p3.x, p3.y);
                this.ctx.lineTo(p4.x, p4.y);
                this.ctx.stroke();
            }
        }
    }

    drawDirectivityPlot() {
        const ctx = this.dirCtx;
        const w = this.dirCanvas.width;
        const h = this.dirCanvas.height;
        const cx = w / 2;
        const cy = h / 2;
        const maxR = Math.min(w, h) / 2 - 20;

        ctx.clearRect(0, 0, w, h);

        ctx.beginPath();
        for (let r = 0.25; r <= 1; r += 0.25) {
            ctx.moveTo(cx + maxR * r, cy);
            ctx.arc(cx, cy, maxR * r, 0, Math.PI * 2);
        }
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
        ctx.lineWidth = 1;
        ctx.stroke();

        for (let i = 0; i < 8; i++) {
            const angle = (i * Math.PI) / 4;
            ctx.beginPath();
            ctx.moveTo(cx, cy);
            ctx.lineTo(cx + Math.cos(angle) * maxR, cy + Math.sin(angle) * maxR);
            ctx.stroke();
        }

        const { angles, splValues } = this.directivityData;
        if (angles.length === 0) return;

        const minSpl = Math.min(...splValues);
        const maxSpl = Math.max(...splValues);

        ctx.beginPath();
        for (let i = 0; i < angles.length; i++) {
            const theta = (angles[i] - 90) * Math.PI / 180;
            const normalized = (splValues[i] - minSpl) / (maxSpl - minSpl + 0.01);
            const r = normalized * maxR * 0.9;

            const x = cx + Math.cos(theta) * r;
            const y = cy + Math.sin(theta) * r;

            if (i === 0) {
                ctx.moveTo(x, y);
            } else {
                ctx.lineTo(x, y);
            }
        }
        ctx.closePath();
        ctx.fillStyle = 'rgba(0, 212, 255, 0.3)';
        ctx.fill();
        ctx.strokeStyle = '#00d4ff';
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.fillStyle = '#8892b0';
        ctx.font = '11px Arial';
        ctx.textAlign = 'center';
        ctx.fillText('0°', cx, cy - maxR - 5);
        ctx.fillText('90°', cx + maxR + 15, cy + 4);
        ctx.fillText('180°', cx, cy + maxR + 15);
        ctx.fillText('270°', cx - maxR - 15, cy + 4);

        ctx.fillStyle = '#00d4ff';
        ctx.font = 'bold 11px Arial';
        ctx.fillText(`Max: ${maxSpl.toFixed(0)} dB`, cx, h - 5);
    }

    drawSpectrumPlot() {
        const ctx = this.specCtx;
        const w = this.specCanvas.width;
        const h = this.specCanvas.height;
        const padding = { top: 20, right: 20, bottom: 40, left: 50 };
        const chartW = w - padding.left - padding.right;
        const chartH = h - padding.top - padding.bottom;

        ctx.clearRect(0, 0, w, h);

        ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
        ctx.fillRect(padding.left, padding.top, chartW, chartH);

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
        ctx.lineWidth = 1;
        for (let i = 0; i <= 5; i++) {
            const y = padding.top + (chartH / 5) * i;
            ctx.beginPath();
            ctx.moveTo(padding.left, y);
            ctx.lineTo(w - padding.right, y);
            ctx.stroke();

            const db = 100 - i * 20;
            ctx.fillStyle = '#8892b0';
            ctx.font = '10px Arial';
            ctx.textAlign = 'right';
            ctx.fillText(db + ' dB', padding.left - 5, y + 3);
        }

        const spectrum = this.currentNoiseResult.spectrum;
        if (!spectrum || spectrum.length === 0) return;

        const maxFreq = spectrum[spectrum.length - 1].frequency;
        const barW = chartW / spectrum.length * 0.7;

        spectrum.forEach((point, i) => {
            const normalizedSpl = Math.max((point.spl - 30) / 90, 0);
            const barH = normalizedSpl * chartH;
            const x = padding.left + (i / spectrum.length) * chartW + (chartW / spectrum.length - barW) / 2;
            const y = padding.top + chartH - barH;

            let r, g, b;
            if (normalizedSpl < 0.33) {
                r = 0; g = 150; b = 255;
            } else if (normalizedSpl < 0.66) {
                r = 200; g = 255; b = 100;
            } else {
                r = 255; g = 100; b = 50;
            }

            ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
            ctx.fillRect(x, y, barW, barH);

            if (i % 4 === 0) {
                ctx.fillStyle = '#8892b0';
                ctx.font = '9px Arial';
                ctx.textAlign = 'center';
                ctx.fillText(point.frequency.toFixed(0) + 'Hz', x + barW / 2, h - padding.bottom + 15);
            }
        });

        ctx.fillStyle = '#00d4ff';
        ctx.font = 'bold 11px Arial';
        ctx.textAlign = 'center';
        ctx.fillText('频率 (Hz)', w / 2, h - 5);

        ctx.save();
        ctx.translate(12, h / 2);
        ctx.rotate(-Math.PI / 2);
        ctx.fillText('声压级 (dB)', 0, 0);
        ctx.restore();
    }

    draw() {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

        this.drawGrid();
        this.drawNoiseCloud();
        this.drawDirectivity();
        this.drawVortices();
        this.drawRotor();
        this.drawObserver();
        this.drawDirectivityPlot();
        this.drawSpectrumPlot();
    }

    animate() {
        const omega = (this.params.rpm * Math.PI) / 30;
        this.rotationAngle += omega * 0.016;

        this.updateVortices();
        this.draw();

        requestAnimationFrame(() => this.animate());
    }

    async saveConfig() {
        try {
            const response = await fetch('/api/rotor-params', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(this.params)
            });
            const result = await response.json();
            if (result.id) {
                alert('配置保存成功！');
                this.loadSavedConfigs();
            }
        } catch (err) {
            console.error('保存配置失败:', err);
            alert('保存配置失败');
        }
    }

    async loadSavedConfigs() {
        try {
            const response = await fetch('/api/rotor-params');
            this.savedConfigs = await response.json();
            this.renderSavedConfigs();
        } catch (err) {
            console.error('加载配置失败:', err);
        }
    }

    renderSavedConfigs() {
        const container = document.getElementById('savedConfigs');
        container.innerHTML = '';

        this.savedConfigs.forEach(config => {
            const div = document.createElement('div');
            div.className = 'list-item';
            div.innerHTML = `
                <div class="list-item-header">
                    <span class="list-item-name">${config.name}</span>
                    <span class="list-item-delete" data-id="${config.id}">×</span>
                </div>
                <div class="list-item-details">
                    ${config.num_blades}桨叶 | ${config.rpm} RPM | R=${config.radius}m
                    ${config.forward_velocity ? ' | V=' + config.forward_velocity + 'm/s' : ''}
                    ${config.trailing_edge_thickness ? ' | TE=' + (config.trailing_edge_thickness * 1000).toFixed(1) + 'mm' : ''}
                </div>
            `;
            div.addEventListener('click', (e) => {
                if (!e.target.classList.contains('list-item-delete')) {
                    this.loadConfig(config);
                }
            });
            div.querySelector('.list-item-delete').addEventListener('click', (e) => {
                e.stopPropagation();
                this.deleteConfig(config.id);
            });
            container.appendChild(div);
        });
    }

    loadConfig(config) {
        this.params = { ...config };

        document.getElementById('configName').value = config.name;
        document.getElementById('numBlades').value = config.num_blades;
        document.getElementById('numBladesValue').textContent = config.num_blades;
        document.getElementById('radius').value = config.radius;
        document.getElementById('radiusValue').textContent = config.radius.toFixed(2);
        document.getElementById('rpm').value = config.rpm;
        document.getElementById('rpmValue').textContent = config.rpm;
        document.getElementById('pitch').value = config.pitch;
        document.getElementById('pitchValue').textContent = config.pitch;
        document.getElementById('chord').value = config.chord_length;
        document.getElementById('chordValue').textContent = config.chord_length.toFixed(3);
        document.getElementById('liftCoeff').value = config.airfoil_lift_coeff;
        document.getElementById('liftCoeffValue').textContent = config.airfoil_lift_coeff.toFixed(2);
        
        const fwdVel = config.forward_velocity || 0;
        document.getElementById('forwardVel').value = fwdVel;
        document.getElementById('forwardVelValue').textContent = fwdVel;

        const teThickness = config.trailing_edge_thickness || 0.001;
        const teThicknessMm = teThickness * 1000;
        document.getElementById('teThickness').value = teThicknessMm;
        document.getElementById('teThicknessValue').textContent = teThicknessMm.toFixed(1);

        this.onParamsChange();
    }

    async deleteConfig(id) {
        if (!confirm('确定要删除这个配置吗？')) return;
        try {
            await fetch(`/api/rotor-params/${id}`, { method: 'DELETE' });
            this.loadSavedConfigs();
        } catch (err) {
            console.error('删除配置失败:', err);
        }
    }

    showConfigModal() {
        const modal = document.getElementById('configModal');
        const listContainer = document.getElementById('configList');
        listContainer.innerHTML = '';

        this.savedConfigs.forEach(config => {
            const div = document.createElement('div');
            div.className = 'list-item';
            div.innerHTML = `
                <div class="list-item-header">
                    <span class="list-item-name">${config.name}</span>
                </div>
                <div class="list-item-details">
                    ${config.num_blades}桨叶 | ${config.rpm} RPM | 桨距${config.pitch}° | 半径${config.radius}m
                    ${config.forward_velocity ? ' | 前飞速度' + config.forward_velocity + 'm/s' : ''}
                </div>
            `;
            div.addEventListener('click', () => {
                this.loadConfig(config);
                modal.classList.add('hidden');
            });
            listContainer.appendChild(div);
        });

        modal.classList.remove('hidden');
    }

    async takeSnapshot() {
        try {
            const snapshotData = {
                rotor_param_id: null,
                observer_x: this.observer.x,
                observer_y: this.observer.y,
                observer_z: this.observer.z,
                spl_db: this.currentNoiseResult.spl,
                frequency: this.currentNoiseResult.frequency,
                directivity_data: this.directivityData,
                spectrum_data: this.currentNoiseResult.spectrum,
                harmonic_data: this.currentNoiseResult.harmonics
            };

            const response = await fetch('/api/snapshots', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(snapshotData)
            });
            const result = await response.json();
            if (result.id) {
                alert('快照保存成功！包含声压谱和频域数据');
                this.loadSnapshots();
            }
        } catch (err) {
            console.error('保存快照失败:', err);
            alert('保存快照失败');
        }
    }

    async loadSnapshots() {
        try {
            const response = await fetch('/api/snapshots');
            this.snapshots = await response.json();
            this.renderSnapshots();
        } catch (err) {
            console.error('加载快照失败:', err);
        }
    }

    renderSnapshots() {
        const container = document.getElementById('snapshots');
        container.innerHTML = '';

        this.snapshots.forEach(snapshot => {
            const div = document.createElement('div');
            div.className = 'list-item';
            const time = new Date(snapshot.created_at).toLocaleString();
            const hasSpectrum = snapshot.spectrum_data && snapshot.spectrum_data.length > 0;
            div.innerHTML = `
                <div class="list-item-header">
                    <span class="list-item-name">快照 #${snapshot.id}</span>
                    <span class="list-item-delete" data-id="${snapshot.id}">×</span>
                </div>
                <div class="list-item-details">
                    ${snapshot.spl_db.toFixed(1)} dB | ${snapshot.frequency.toFixed(0)} Hz
                    ${hasSpectrum ? '<br><span style="color:#00cc66">✓ 含声压谱</span>' : ''}
                    <br>
                    ${time}
                </div>
            `;
            div.addEventListener('click', (e) => {
                if (!e.target.classList.contains('list-item-delete')) {
                    this.loadSnapshot(snapshot);
                }
            });
            div.querySelector('.list-item-delete').addEventListener('click', (e) => {
                e.stopPropagation();
                this.deleteSnapshot(snapshot.id);
            });
            container.appendChild(div);
        });
    }

    loadSnapshot(snapshot) {
        this.observer.x = snapshot.observer_x;
        this.observer.y = snapshot.observer_y;
        this.observer.z = snapshot.observer_z;
        this.directivityData = snapshot.directivity_data || { angles: [], splValues: [] };
        this.currentNoiseResult.spectrum = snapshot.spectrum_data || [];
        this.currentNoiseResult.harmonics = snapshot.harmonic_data || [];

        document.getElementById('obsX').value = snapshot.observer_x;
        document.getElementById('obsXValue').textContent = snapshot.observer_x.toFixed(1);
        document.getElementById('obsY').value = snapshot.observer_y;
        document.getElementById('obsYValue').textContent = snapshot.observer_y.toFixed(1);
        document.getElementById('obsZ').value = snapshot.observer_z;
        document.getElementById('obsZValue').textContent = snapshot.observer_z.toFixed(1);

        this.currentNoiseResult.spl = snapshot.spl_db;
        this.currentNoiseResult.frequency = snapshot.frequency;
        this.updateResultsDisplay();
    }

    async deleteSnapshot(id) {
        if (!confirm('确定要删除这个快照吗？')) return;
        try {
            await fetch(`/api/snapshots/${id}`, { method: 'DELETE' });
            this.loadSnapshots();
        } catch (err) {
            console.error('删除快照失败:', err);
        }
    }
}

window.addEventListener('DOMContentLoaded', () => {
    new DroneNoiseSimulator();
});

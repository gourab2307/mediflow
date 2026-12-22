// Fictional portfolio data only. Run explicitly; importing this file never connects to MongoDB.
const { randomBytes } = require('node:crypto');
const { mkdtemp, writeFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const Department = require('../models/Department');
const Doctor = require('../models/Doctor');
const DoctorAvailability = require('../models/DoctorAvailability');
const User = require('../models/User');
const { normalizeIndianMobile } = require('../validation/indianMobile');

const CONFIRMATION = 'SEED_DEMO_HOSPITAL';
const targets = [
  ['Cardiology', 3, 'Adult heart and circulation care', [
    ['Aarya Nair', 'DM Cardiology', 'Cardiology', 16, 1400],
    ['Kabir Menon', 'DM Cardiology', 'Preventive Cardiology', 11, 1200],
    ['Meera Sethi', 'MD Medicine, DM Cardiology', 'Clinical Cardiology', 9, 1100]]],
  ['Neurology', 3, 'Adult nervous-system consultations', [
    ['Rohan Iyer', 'DM Neurology', 'Neurology', 17, 1500],
    ['Tara Bedi', 'DM Neurology', 'General Neurology', 10, 1200],
    ['Nikhil Rao', 'MD Medicine, DM Neurology', 'Clinical Neurology', 8, 1050]]],
  ['Orthopedics', 3, 'Bone, joint and mobility consultations', [
    ['Ishaan Kulkarni', 'MS Orthopedics', 'Orthopedics', 19, 1300],
    ['Zoya Kapur', 'DNB Orthopedics', 'Joint Care', 12, 1100],
    ['Arjun Pillai', 'MS Orthopedics', 'Sports Orthopedics', 7, 900]]],
  ['General Medicine', 4, 'General adult medical consultations', [
    ['Sana Desai', 'MD General Medicine', 'General Medicine', 18, 900],
    ['Dev Malhotra', 'MD Internal Medicine', 'Internal Medicine', 13, 850],
    ['Leena Shah', 'DNB General Medicine', 'General Medicine', 9, 700],
    ['Vivaan Joshi', 'MD General Medicine', 'Primary Care', 5, 600]]],
  ['Pediatrics', 3, 'Child and adolescent consultations', [
    ['Anika Bose', 'MD Pediatrics', 'Pediatrics', 15, 1000],
    ['Reyansh Naik', 'DNB Pediatrics', 'Child Health', 9, 800],
    ['Diya Khanna', 'MD Pediatrics', 'Adolescent Health', 6, 700]]],
  ['Dermatology', 2, 'Skin and hair consultations', [
    ['Kavya Chopra', 'MD Dermatology', 'Dermatology', 14, 1000],
    ['Aditya Sen', 'DNB Dermatology', 'Clinical Dermatology', 8, 850]]],
  ['ENT', 2, 'Ear, nose and throat consultations', [
    ['Mira Fernandes', 'MS ENT', 'Otolaryngology', 13, 950],
    ['Yash Oberoi', 'DNB ENT', 'ENT', 7, 750]]],
  ['Ophthalmology', 2, 'Eye health consultations', [
    ['Priya Venkatesh', 'MS Ophthalmology', 'Ophthalmology', 16, 1100],
    ['Aman Qureshi', 'DNB Ophthalmology', 'General Ophthalmology', 8, 850]]],
  ['Gynecology', 3, 'Women’s health consultations', [
    ['Riya Chatterjee', 'MS Obstetrics and Gynecology', 'Gynecology', 17, 1300],
    ['Farah Siddiqui', 'DNB Obstetrics and Gynecology', 'Obstetrics and Gynecology', 11, 1050],
    ['Naina Shetty', 'MS Obstetrics and Gynecology', 'Gynecology', 7, 850]]],
  ['Gastroenterology', 3, 'Digestive health consultations', [
    ['Kunal Bhat', 'DM Gastroenterology', 'Gastroenterology', 18, 1450],
    ['Ira Mukherjee', 'DM Gastroenterology', 'Digestive Health', 10, 1150],
    ['Samar Reddy', 'MD Medicine, DM Gastroenterology', 'Clinical Gastroenterology', 6, 950]]],
];

const key = (value) => value.trim().toLowerCase();
const emailFor = (department, index) => `mediflow.demo.${department.toLowerCase().replace(/[^a-z]+/g, '-')}.${index + 1}@example.test`;
const weekFor = (index) => Array.from({ length: 7 }, (_, weekday) => ({ weekday, intervals: weekday === 0 || (weekday === 6 && index % 2 === 0) ? [] : [
  { startTime: index % 2 ? '08:00' : '09:00', endTime: index % 2 ? '11:00' : '12:00' },
  { startTime: index % 2 ? '12:00' : '13:00', endTime: index % 2 ? '13:00' : '14:00' },
] }));

function profileFor(department, index) {
  const [person, qualification, specialization, experience, consultationFee] = department[3][index];
  const number = targets.slice(0, targets.indexOf(department)).reduce((sum, row) => sum + row[1], 0) + index + 1;
  return {
    name: `Dr. ${person} (Demo)`, qualification, specialization, experience, consultationFee,
    phone: `900000${String(number).padStart(4, '0')}`,
    bio: `Fictional MediFlow demo doctor with ${experience} years of experience in ${specialization.toLowerCase()}. This profile is for portfolio demonstration only.`,
    email: emailFor(department[0], index), weeklyHours: weekFor(number),
  };
}

function planSeed(existingDepartments, existingDoctors, existingUsers) {
  const byName = new Map();
  for (const department of existingDepartments) {
    const name = key(department.name);
    if (byName.has(name)) throw new Error('Duplicate department names prevent a safe seed.');
    byName.set(name, department);
  }
  const targetNames = new Set(targets.map((row) => key(row[0])));
  if ([...byName.keys()].some((name) => !targetNames.has(name)) ||
      existingDoctors.some((doctor) => !existingDepartments.some((department) =>
        targetNames.has(key(department.name)) && String(doctor.department) === String(department._id)))) {
    throw new Error('Existing departments or doctors outside the target prevent an exact 10-department, 28-doctor seed.');
  }
  const usedEmails = new Set(existingUsers.map((user) => key(user.email)));
  const plan = targets.map((target) => {
    const [name, count] = target;
    const current = byName.get(key(name));
    const existingCount = current ? existingDoctors.filter((doctor) => String(doctor.department) === String(current._id)).length : 0;
    if (existingCount > count) throw new Error(`Existing doctor count exceeds the target for ${name}.`);
    const needed = Math.max(0, count - existingCount);
    if (needed && current?.isActive === false) throw new Error(`Inactive department cannot receive demo doctors: ${name}.`);
    const candidates = target[3].map((_, index) => profileFor(target, index))
      .filter((profile) => !usedEmails.has(key(profile.email)));
    if (candidates.length < needed) throw new Error(`Existing demo account conflicts prevent a safe seed: ${name}.`);
    const create = candidates.slice(0, needed);
    for (const profile of create) usedEmails.add(key(profile.email));
    return { name, description: target[2], existingId: current?._id ?? null,
      existingCount, targetCount: count, create,
      needsHead: !current?.headOfDepartment && (needed > 0 || existingDoctors.some((doctor) =>
        String(doctor.department) === String(current?._id) && doctor.isActive !== false)) };
  });
  return plan;
}

async function readPlan(session) {
  // Also used inside a transaction: do not run operations on one session concurrently.
  const departments = await Department.find().select('_id name isActive headOfDepartment').session(session).lean();
  const doctors = await Doctor.find().select('_id department isActive').session(session).lean();
  const users = await User.find({ email: /^mediflow\.demo\./ }).select('email').session(session).lean();
  return { plan: planSeed(departments, doctors, users), departments, doctors };
}

function validateProfiles() {
  const names = new Set();
  const emails = new Set();
  for (const department of targets) {
    if (department[1] !== department[3].length) throw new Error('Demo profile count is invalid.');
    for (let index = 0; index < department[1]; index++) {
      const profile = profileFor(department, index);
      if (names.has(profile.name) || emails.has(profile.email) || !normalizeIndianMobile(profile.phone)
        || profile.consultationFee < 400 || profile.consultationFee > 1500) throw new Error('Demo profile is invalid.');
      names.add(profile.name); emails.add(profile.email);
    }
  }
}

async function applyPlan(plan, departments, doctors, credentialPath) {
  const passwords = new Map();
  const credentials = [];
  for (const row of plan) for (const profile of row.create) {
    const password = randomBytes(32).toString('base64url');
    passwords.set(profile.email, { password, hash: await bcrypt.hash(password, 12) });
    credentials.push({ email: profile.email, password });
  }
  // Persist the recovery copy before creating accounts; remove it if the transaction fails.
  if (credentials.length) await writeFile(credentialPath, JSON.stringify(credentials, null, 2), { flag: 'wx', mode: 0o600 });
  await mongoose.connection.transaction(async (session) => {
    // Rebuild these per callback: Mongoose may retry a transaction after a write conflict.
    const departmentByName = new Map(departments.map((row) => [key(row.name), row]));
    const doctorByDepartment = new Map();
    for (const doctor of doctors) {
      const id = String(doctor.department);
      if (doctor.isActive !== false && !doctorByDepartment.has(id)) doctorByDepartment.set(id, doctor._id);
    }
    const latest = await readPlan(session);
    if (JSON.stringify(latest.plan.map((row) => [row.name, String(row.existingId), row.existingCount,
      row.needsHead, row.create.map((p) => p.email)])) !==
      JSON.stringify(plan.map((row) => [row.name, String(row.existingId), row.existingCount,
        row.needsHead, row.create.map((p) => p.email)]))) {
      throw new Error('Hospital data changed after preview; rerun the seed.');
    }
    for (const row of plan) {
      let department = departmentByName.get(key(row.name));
      if (!department) {
        [department] = await Department.create([{ name: row.name, description: row.description }], { session });
      }
      for (const profile of row.create) {
        const [user] = await User.create([{ name: profile.name, email: profile.email,
          password: passwords.get(profile.email).hash, role: 'doctor' }], { session });
        const [doctor] = await Doctor.create([{ userId: user._id, name: profile.name,
          specialization: profile.specialization, qualification: profile.qualification,
          experience: profile.experience, phone: profile.phone, department: department._id,
          consultationFee: profile.consultationFee, bio: profile.bio }], { session });
        await DoctorAvailability.create([{ doctor: doctor._id, timezone: 'UTC',
          slotDurationMinutes: 30, weeklyHours: profile.weeklyHours }], { session });
        if (!doctorByDepartment.has(String(department._id))) doctorByDepartment.set(String(department._id), doctor._id);
      }
      if (!department.headOfDepartment) {
        const head = doctorByDepartment.get(String(department._id));
        if (head) await Department.updateOne({ _id: department._id, headOfDepartment: null },
          { $set: { headOfDepartment: head } }, { session });
      }
    }
  });
}

async function main(args = process.argv.slice(2)) {
  const apply = args.includes('--apply');
  const allowed = apply ? ['--apply', `--confirm=${CONFIRMATION}`] : ['--dry-run'];
  if (args.some((arg) => !allowed.includes(arg)) || (apply && !args.includes(`--confirm=${CONFIRMATION}`))) {
    throw new Error(`Use --dry-run or --apply --confirm=${CONFIRMATION}.`);
  }
  validateProfiles();
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required.');
  let credentialDirectory;
  try {
    await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000,
      autoIndex: false, autoCreate: false });
    const { plan, departments, doctors } = await readPlan();
    console.log(`Demo seed ${apply ? 'apply' : 'preview'}: ${plan.reduce((sum, row) => sum + row.create.length, 0)} doctors and ${plan.filter((row) => !row.existingId).length} departments to create.`);
    console.log(`${plan.filter((row) => row.needsHead).length} department heads to assign where currently unset.`);
    for (const row of plan) console.log(`${row.name}: ${row.existingCount} existing, ${row.create.length} planned, target ${row.targetCount}`);
    if (!apply) return;
    if (plan.every((row) => row.create.length === 0 && row.existingId && !row.needsHead)) {
      console.log('Targets already satisfied; no changes made.');
      return;
    }
    // Credentials are never written inside the repository or printed to stdout.
    if (plan.some((row) => row.create.length)) credentialDirectory = await mkdtemp(join(tmpdir(), 'mediflow-demo-'));
    await applyPlan(plan, departments, doctors,
      credentialDirectory && join(credentialDirectory, 'doctor-credentials.json'));
    console.log('Seed completed.');
    if (credentialDirectory) console.log(`New account credentials were saved with owner-only permissions in ${credentialDirectory}.`);
  } catch (error) {
    if (credentialDirectory) await rm(credentialDirectory, { recursive: true, force: true });
    throw error;
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  require('dotenv').config();
  main().catch(() => {
    console.error('Demo seed failed. Check configuration, existing data and database availability.');
    process.exitCode = 1;
  });
}

module.exports = { targets, profileFor, planSeed, validateProfiles, main };
